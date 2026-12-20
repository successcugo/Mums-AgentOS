import { Router } from 'express';
import { getAppConfig } from '../config.ts';
import { AGENTOS_TOOLS, ALL_OAUTH_SCOPES } from './toolRegistry.ts';
import { evaluateAndExecuteTool, type CallerContext } from './policyEngine.ts';
import { validateBearerToken } from '../oauth/helpers.ts';
import { createRateLimiter } from '../security/rateLimiter.ts';
import { decryptSecret, type EncryptedBlob } from '../security/crypto.ts';
import { getFreshIdTokenFromRefresh } from '../security/firestoreVault.ts';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: string | number | null | undefined, result: unknown) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    result,
  };
}

function rpcError(id: string | number | null | undefined, code: number, message: string, data?: unknown) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message, data },
  };
}

function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const parts = authHeader.trim().split(' ');
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer') return null;
  return parts[1] || null;
}

export function createMcpServerRouter(): Router {
  const router = Router();
  const limiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    keyPrefix: 'mcp',
  });

  router.use(limiter);

  // Streamable HTTP transport metadata probe (GET /mcp)
  router.get('/', (_req, res) => {
    const cfg = getAppConfig();
    res.status(200).json({
      server: 'AgentOS MCP Server',
      endpoint: cfg.mcpResourceUri,
      transport: 'streamable-http',
      protocolVersion: cfg.mcpProtocolVersion,
      mode: cfg.mode,
      protectedResourceMetadata: `${cfg.appBaseUrl}/.well-known/oauth-protected-resource`,
      publishedToolsCount: AGENTOS_TOOLS.length,
      scopesCount: ALL_OAUTH_SCOPES.length,
      note: 'Send JSON-RPC 2.0 POST requests to /mcp with Authorization: Bearer <token>.',
    });
  });

  // Main JSON-RPC 2.0 Streamable HTTP handler (POST /mcp)
  router.post('/', async (req, res) => {
    const cfg = getAppConfig();
    const body = req.body as JsonRpcRequest | undefined;
    if (!body || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      res.status(400).json(rpcError(body?.id, -32600, 'Invalid JSON-RPC 2.0 request.'));
      return;
    }

    const method = body.method;
    const params = (body.params && typeof body.params === 'object') ? body.params : {};

    // Public protocol handshake & ping
    if (method === 'initialize') {
      res.status(200).json(
        rpcResult(body.id, {
          protocolVersion: cfg.mcpProtocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: {
            name: 'AgentOS',
            version: '1.0.0-mvp',
            mode: cfg.mode,
          },
        }),
      );
      return;
    }

    if (method === 'ping') {
      res.status(200).json(rpcResult(body.id, { status: 'pong', mode: cfg.mode }));
      return;
    }

    if (method === 'notifications/initialized') {
      res.status(204).end();
      return;
    }

    // Authenticate bearer token (never accept bearer tokens in URLs!)
    if (typeof req.query['access_token'] === 'string' || typeof req.query['token'] === 'string') {
      res.status(401).json(
        rpcError(body.id, -32001, 'Bearer tokens must never be transmitted in URL query strings.'),
      );
      return;
    }

    const bearer = extractBearer(req.headers.authorization);
    let caller: CallerContext | null = null;
    if (bearer) {
      const validated = validateBearerToken(bearer);
      if (!validated) {
        res
          .status(401)
          .setHeader(
            'WWW-Authenticate',
            `Bearer resource_metadata="${cfg.appBaseUrl}/.well-known/oauth-protected-resource", error="invalid_token"`,
          )
          .json(rpcError(body.id, -32001, 'Invalid, expired, revoked, or wrong-audience bearer token.'));
        return;
      }
      let firebaseIdToken: string | undefined;
      if (validated.fbr) {
        try {
          const fbRefresh = decryptSecret(JSON.parse(validated.fbr) as EncryptedBlob);
          const fresh = await getFreshIdTokenFromRefresh(validated.sub, fbRefresh);
          if (fresh) firebaseIdToken = fresh;
        } catch {
          // Proceed without Firestore token if refresh fails
        }
      }
      caller = {
        clientId: validated.clientId,
        ownerUid: validated.sub,
        ownerEmail: validated.email,
        firebaseIdToken,
        scopes: validated.scopes,
        allowedProjectIds: validated.projectIds,
        isAdmin: false,
        mode: validated.mode,
      };
    }

    if (method === 'tools/list') {
      const cursorRaw = typeof params['cursor'] === 'string' ? Number(params['cursor']) : 0;
      const offset = Number.isFinite(cursorRaw) && cursorRaw >= 0 ? Math.floor(cursorRaw) : 0;
      const pageSize = 25;

      const visibleTools = caller
        ? AGENTOS_TOOLS.filter((t) =>
            t.requiredScopes.every((s) => caller!.scopes.includes(s)),
          )
        : AGENTOS_TOOLS;

      const page = visibleTools.slice(offset, offset + pageSize);
      const nextCursor = offset + pageSize < visibleTools.length ? String(offset + pageSize) : undefined;

      res.status(200).json(
        rpcResult(body.id, {
          tools: page.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: {
              domain: t.domain,
              riskLevel: t.riskLevel,
              approvalPolicy: t.approvalPolicy,
              requiredScopes: t.requiredScopes,
              idempotent: t.idempotent,
              implementationStatus: t.implementationStatus,
            },
          })),
          ...(nextCursor ? { nextCursor } : {}),
          totalCount: visibleTools.length,
          filteredByGrant: Boolean(caller),
        }),
      );
      return;
    }

    if (method === 'resources/list') {
      res.status(200).json(
        rpcResult(body.id, {
          resources: [
            {
              uri: 'agentos://spec/active/{projectId}',
              name: 'Active Project Constitution',
              description: 'Versioned brand rules, prohibited claims, and output template isolated to one project.',
              mimeType: 'application/json',
            },
            {
              uri: 'agentos://registry/tools',
              name: 'AgentOS Tool Registry Manifest',
              description: 'Read-only metadata catalog of registered enterprise MCP tools and scopes.',
              mimeType: 'application/json',
            },
          ],
        }),
      );
      return;
    }

    if (method === 'resources/read') {
      const uri = typeof params['uri'] === 'string' ? params['uri'] : '';
      if (uri === 'agentos://registry/tools') {
        res.status(200).json(
          rpcResult(body.id, {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(
                  AGENTOS_TOOLS.map((t) => ({
                    name: t.name,
                    domain: t.domain,
                    riskLevel: t.riskLevel,
                    requiredScopes: t.requiredScopes,
                    status: t.implementationStatus,
                  })),
                ),
              },
            ],
          }),
        );
        return;
      }
      res.status(404).json(rpcError(body.id, -32002, 'Resource not found or requires project-scoped authorization.'));
      return;
    }

    if (method === 'prompts/list') {
      res.status(200).json(
        rpcResult(body.id, {
          prompts: [
            {
              name: 'agentos.delegate_task',
              description: 'Structured delegation contract template binding project constitution version, allowed tools, and risk policy.',
              arguments: [
                { name: 'projectId', required: true },
                { name: 'objective', required: true },
              ],
            },
            {
              name: 'agentos.constitution_check',
              description: 'Validate a draft deliverable against prohibited claims and project approval requirements.',
              arguments: [
                { name: 'projectId', required: true },
                { name: 'draftText', required: true },
              ],
            },
          ],
        }),
      );
      return;
    }

    if (method === 'tools/call') {
      if (!caller) {
        res
          .status(401)
          .setHeader(
            'WWW-Authenticate',
            `Bearer resource_metadata="${cfg.appBaseUrl}/.well-known/oauth-protected-resource"`,
          )
          .json(rpcError(body.id, -32001, 'Authorization bearer token is required to call AgentOS tools.'));
        return;
      }
      const toolName = typeof params['name'] === 'string' ? params['name'] : '';
      const rawArgs =
        params['arguments'] && typeof params['arguments'] === 'object'
          ? (params['arguments'] as Record<string, unknown>)
          : {};

      const evaluation = await evaluateAndExecuteTool(toolName, rawArgs, caller);
      res.status(200).json(
        rpcResult(body.id, {
          isError: !evaluation.allowed && evaluation.outcome !== 'approval_required',
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  outcome: evaluation.outcome,
                  allowed: evaluation.allowed,
                  reason: evaluation.reason,
                  riskLevel: evaluation.riskLevel,
                  payloadHash: evaluation.payloadHash,
                  mode: evaluation.mode,
                  result: evaluation.result,
                },
                null,
                2,
              ),
            },
          ],
          structuredContent: evaluation,
        }),
      );
      return;
    }

    res.status(404).json(rpcError(body.id, -32601, `Method "${method}" not implemented.`));
  });

  return router;
}

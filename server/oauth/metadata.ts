import { Router } from 'express';
import { z } from 'zod';
import { getAppConfig } from '../config.ts';
import { ALL_OAUTH_SCOPES } from '../mcp/toolRegistry.ts';
import {
  mintDemoAccessToken,
  revokeAccessToken,
  validateBearerToken,
} from './helpers.ts';

export function createWellKnownRouter(): Router {
  const router = Router();

  // RFC 9728 — Protected Resource Metadata for MCP endpoint
  router.get('/oauth-protected-resource', (_req, res) => {
    const cfg = getAppConfig();
    res.json({
      resource: cfg.mcpResourceUri,
      authorization_servers: [cfg.oauthIssuer],
      scopes_supported: ALL_OAUTH_SCOPES,
      bearer_methods_supported: ['header'],
      resource_documentation: `${cfg.appBaseUrl}/settings`,
      agentos_mode: cfg.mode,
    });
  });

  // RFC 8414 — Authorization Server Metadata
  router.get('/oauth-authorization-server', (_req, res) => {
    const cfg = getAppConfig();
    res.json({
      issuer: cfg.oauthIssuer,
      authorization_endpoint: `${cfg.oauthIssuer}/api/oauth/authorize`,
      token_endpoint: `${cfg.oauthIssuer}/api/oauth/token`,
      revocation_endpoint: `${cfg.oauthIssuer}/api/oauth/revoke`,
      registration_endpoint: `${cfg.oauthIssuer}/api/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
      scopes_supported: ALL_OAUTH_SCOPES,
      service_documentation: `${cfg.appBaseUrl}/settings`,
      agentos_mode: cfg.mode,
    });
  });

  // Optional A2A (Agent-to-Agent) capability card descriptor
  router.get('/agent.json', (_req, res) => {
    const cfg = getAppConfig();
    res.json({
      name: 'AgentOS Enterprise Hub',
      description: 'Central enterprise operating system exposing OAuth-protected MCP tools and delegation contracts.',
      url: cfg.appBaseUrl,
      version: '1.0.0-mvp',
      protocols: {
        mcp: {
          endpoint: cfg.mcpResourceUri,
          transport: 'streamable-http',
          protocolVersion: cfg.mcpProtocolVersion,
        },
        a2a: {
          status: 'adapter_ready',
          note: 'A2A delegation adapter scaffolded for Stage 5 expansion. Distinct from MCP.',
        },
      },
      authentication: {
        schemes: ['oauth2'],
        protectedResourceMetadata: `${cfg.appBaseUrl}/.well-known/oauth-protected-resource`,
      },
    });
  });

  return router;
}

const DemoGrantSchema = z.object({
  clientId: z.string().min(2).max(128).regex(/^[a-zA-Z0-9_.\-]+$/),
  scopes: z.array(z.string().min(1).max(64)).max(40),
  projectIds: z.array(z.string().min(1).max(128)).max(30),
});

export function createOAuthApiRouter(): Router {
  const router = Router();

  router.get('/metadata', (_req, res) => {
    const cfg = getAppConfig();
    res.json({
      issuer: cfg.oauthIssuer,
      resource: cfg.mcpResourceUri,
      protocolVersion: cfg.mcpProtocolVersion,
      mode: cfg.mode,
      scopesSupported: ALL_OAUTH_SCOPES,
      pkceRequired: true,
      supportedCodeChallengeMethod: 'S256',
      note:
        cfg.mode === 'demo'
          ? 'Stage 1 Demo Mode: Demo grants issue short-lived audience-bound sandbox tokens strictly for MCP verification.'
          : 'Live Mode enabled.',
    });
  });

  router.get('/authorize', (req, res) => {
    const clientId = typeof req.query['client_id'] === 'string' ? req.query['client_id'] : '';
    const scope = typeof req.query['scope'] === 'string' ? req.query['scope'] : '';
    const redirectUri = typeof req.query['redirect_uri'] === 'string' ? req.query['redirect_uri'] : '';
    const codeChallenge = typeof req.query['code_challenge'] === 'string' ? req.query['code_challenge'] : '';
    const codeChallengeMethod = typeof req.query['code_challenge_method'] === 'string' ? req.query['code_challenge_method'] : '';

    if (codeChallenge && codeChallengeMethod !== 'S256') {
      res.status(400).json({ error: 'invalid_request', error_description: 'Only PKCE S256 is supported.' });
      return;
    }

    res.status(200).json({
      status: 'consent_required',
      mode: getAppConfig().mode,
      clientId,
      redirectUri,
      requestedScopes: scope.split(' ').filter(Boolean),
      pkceMethod: codeChallengeMethod || 'not_provided',
      message: 'Review and authorize external agent scopes in the AgentOS Settings & Security → OAuth Access Manager console.',
    });
  });

  // Explicit Demo-labeled token issuance for testing inbound MCP OAuth authorization
  router.post('/demo-token', (req, res) => {
    const parsed = DemoGrantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request', details: parsed.error.flatten() });
      return;
    }
    const validScopes = parsed.data.scopes.filter((s) => ALL_OAUTH_SCOPES.includes(s));
    if (validScopes.length === 0) {
      res.status(400).json({ error: 'invalid_scope', message: 'Provide at least one recognized AgentOS OAuth scope.' });
      return;
    }
    const tokenInfo = mintDemoAccessToken({
      clientId: parsed.data.clientId,
      scopes: validScopes,
      projectIds: parsed.data.projectIds,
    });
    res.status(200).json({
      token_type: 'Bearer',
      access_token: tokenInfo.accessToken,
      expires_in: tokenInfo.expiresInSec,
      expires_at: tokenInfo.expiresAt,
      scope: validScopes.join(' '),
      resource: getAppConfig().mcpResourceUri,
      mode: 'demo',
    });
  });

  router.post('/token', (_req, res) => {
    res.status(501).json({
      error: 'unsupported_in_demo_stage',
      error_description: 'Stage 1 runs in Demo mode. Use the AgentOS OAuth Access Manager or POST /api/oauth/demo-token to test scoped MCP calls. Stage 2 integrates a full production OAuth 2.1 authorization server.',
    });
  });

  router.post('/revoke', (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!token) {
      res.status(400).json({ error: 'invalid_request', message: 'Token parameter is required.' });
      return;
    }
    const revoked = revokeAccessToken(token);
    res.status(200).json({ revoked });
  });

  router.post('/introspect', (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!token) {
      res.status(200).json({ active: false });
      return;
    }
    const valid = validateBearerToken(token);
    if (!valid) {
      res.status(200).json({ active: false });
      return;
    }
    res.status(200).json({
      active: true,
      client_id: valid.clientId,
      scope: valid.scopes.join(' '),
      aud: valid.audience,
      iss: valid.issuer,
      exp: Math.floor(valid.expiresAt / 1000),
      mode: valid.mode,
    });
  });

  return router;
}

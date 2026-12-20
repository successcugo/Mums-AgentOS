import { Router } from 'express';
import { z } from 'zod';
import { getAppConfig } from '../config.ts';
import { ALL_OAUTH_SCOPES } from '../mcp/toolRegistry.ts';
import { createRateLimiter } from '../security/rateLimiter.ts';
import { encryptSecret } from '../security/crypto.ts';
import {
  consumeAuthorizationCode,
  consumeConsentRequest,
  createAuthorizationCode,
  createConsentRequest,
  getRegisteredClient,
  isValidRedirectUri,
  issueTokenPair,
  listRegisteredClients,
  registerDynamicClient,
  revokeAccessToken,
  validateBearerToken,
  validateRefreshToken,
  verifyClientSecret,
  verifyOwnerCredentials,
  verifyPkceS256,
} from './helpers.ts';
import { renderConsentPage, renderOAuthErrorPage } from './consentHtml.ts';

const SUPPORTED_SCOPES = [...ALL_OAUTH_SCOPES, 'offline_access'];

function buildAuthServerMetadata() {
  const cfg = getAppConfig();
  return {
    issuer: cfg.oauthIssuer,
    authorization_endpoint: `${cfg.oauthIssuer}/oauth/authorize`,
    token_endpoint: `${cfg.oauthIssuer}/api/oauth/token`,
    revocation_endpoint: `${cfg.oauthIssuer}/api/oauth/revoke`,
    introspection_endpoint: `${cfg.oauthIssuer}/api/oauth/introspect`,
    registration_endpoint: `${cfg.oauthIssuer}/api/oauth/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: SUPPORTED_SCOPES,
    service_documentation: `${cfg.appBaseUrl}/settings`,
    agentos_mode: cfg.mode,
  };
}

function buildProtectedResourceMetadata() {
  const cfg = getAppConfig();
  return {
    resource: cfg.mcpResourceUri,
    authorization_servers: [cfg.oauthIssuer],
    scopes_supported: SUPPORTED_SCOPES,
    bearer_methods_supported: ['header'],
    resource_documentation: `${cfg.appBaseUrl}/settings`,
    agentos_mode: cfg.mode,
  };
}

export function createWellKnownRouter(): Router {
  const router = Router();

  // RFC 9728 — Protected Resource Metadata (root + path-scoped /mcp discovery)
  router.get(['/oauth-protected-resource', '/oauth-protected-resource/mcp'], (_req, res) => {
    res.json(buildProtectedResourceMetadata());
  });

  // RFC 8414 — Authorization Server Metadata (+ OpenID discovery alias for client compatibility)
  router.get(['/oauth-authorization-server', '/oauth-authorization-server/mcp', '/openid-configuration'], (_req, res) => {
    res.json(buildAuthServerMetadata());
  });

  // A2A (Agent-to-Agent) capability card descriptor
  router.get('/agent.json', (_req, res) => {
    const cfg = getAppConfig();
    res.json({
      name: 'AgentOS Enterprise Hub',
      description: 'Central enterprise operating system exposing OAuth 2.1-protected MCP tools for ChatGPT, Claude, Gemini, and automation clients.',
      url: cfg.appBaseUrl,
      version: '1.0.0',
      protocols: {
        mcp: {
          endpoint: cfg.mcpResourceUri,
          transport: 'streamable-http',
          protocolVersion: cfg.mcpProtocolVersion,
        },
        a2a: {
          status: 'adapter_ready',
          note: 'A2A delegation card distinct from MCP.',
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

// Standalone OAuth 2.1 Authorize & Consent Router (mounted at /oauth)
export function createOAuthAuthorizeRouter(): Router {
  const router = Router();
  router.use(
    createRateLimiter({
      windowMs: 60_000,
      maxRequests: 40,
      keyPrefix: 'oauth-consent',
    }),
  );

  router.get('/authorize', (req, res) => {
    const cfg = getAppConfig();
    const responseType = typeof req.query['response_type'] === 'string' ? req.query['response_type'] : '';
    const clientId = typeof req.query['client_id'] === 'string' ? req.query['client_id'] : '';
    const redirectUri = typeof req.query['redirect_uri'] === 'string' ? req.query['redirect_uri'] : '';
    const scopeRaw = typeof req.query['scope'] === 'string' ? req.query['scope'] : '';
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : '';
    const codeChallenge = typeof req.query['code_challenge'] === 'string' ? req.query['code_challenge'] : '';
    const codeChallengeMethod = typeof req.query['code_challenge_method'] === 'string' ? req.query['code_challenge_method'] : 'S256';
    const resource = typeof req.query['resource'] === 'string' ? req.query['resource'] : cfg.mcpResourceUri;

    if (responseType !== 'code') {
      res.status(400).type('html').send(renderOAuthErrorPage('Unsupported response type', 'Only response_type=code is supported by AgentOS OAuth 2.1.'));
      return;
    }

    if (!clientId || !redirectUri) {
      res.status(400).type('html').send(renderOAuthErrorPage('Missing OAuth parameters', 'client_id and redirect_uri are required.'));
      return;
    }

    if (!isValidRedirectUri(redirectUri)) {
      res.status(400).type('html').send(renderOAuthErrorPage('Invalid redirect URI', 'Redirect URI must use HTTPS (or http://localhost for local MCP tools).'));
      return;
    }

    const registered = getRegisteredClient(clientId);
    if (!registered) {
      res.status(400).type('html').send(renderOAuthErrorPage('Unknown OAuth client', 'This client is not registered with AgentOS. Re-add the connector so it registers via /api/oauth/register.'));
      return;
    }

    if (!registered.redirectUris.includes(redirectUri)) {
      res.status(400).type('html').send(renderOAuthErrorPage('Redirect URI mismatch', 'The requested redirect_uri does not match this client’s registered URIs.'));
      return;
    }

    if (!codeChallenge || codeChallengeMethod !== 'S256') {
      res.status(400).type('html').send(renderOAuthErrorPage('PKCE S256 required', 'AgentOS requires code_challenge with code_challenge_method=S256 for all OAuth 2.1 clients.'));
      return;
    }

    const parsedScopes = scopeRaw
      .split(/\s+/)
      .filter((s) => SUPPORTED_SCOPES.includes(s));
    const requestedScopes = parsedScopes.length > 0
      ? parsedScopes
      : ['context:read', 'projects:read', 'specs:read', 'knowledge:read', 'tasks:read', 'tasks:write', 'workflows:read', 'calendar:read', 'analytics:read', 'offline_access'];

    const consent = createConsentRequest({
      clientId: registered.clientId,
      clientName: registered.clientName,
      redirectUri,
      responseType,
      requestedScopes,
      state,
      codeChallenge,
      codeChallengeMethod,
      resource: resource || cfg.mcpResourceUri,
    });

    const redirectHost = new URL(redirectUri).host;
    res.status(200).type('html').send(
      renderConsentPage({
        consentId: consent.id,
        clientName: consent.clientName,
        redirectHost,
        resourceUri: consent.resource,
        scopes: consent.requestedScopes,
      }),
    );
  });

  router.post('/authorize/decision', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const consentId = typeof body['consent_id'] === 'string' ? body['consent_id'] : '';
    const decision = typeof body['decision'] === 'string' ? body['decision'] : 'deny';
    const email = typeof body['email'] === 'string' ? body['email'].trim() : '';
    const password = typeof body['password'] === 'string' ? body['password'] : '';
    const rawScopes = body['scopes'];
    const selectedScopesList = Array.isArray(rawScopes)
      ? rawScopes.map((s) => String(s))
      : typeof rawScopes === 'string'
        ? [rawScopes]
        : [];

    const consent = consumeConsentRequest(consentId);
    if (!consent) {
      res.status(400).type('html').send(renderOAuthErrorPage('Authorization expired', 'This authorization request expired or was already used. Please reconnect from your AI app.'));
      return;
    }

    const redirectUrl = new URL(consent.redirectUri);
    if (decision !== 'approve') {
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set('error_description', 'Owner denied authorization request.');
      if (consent.state) redirectUrl.searchParams.set('state', consent.state);
      res.redirect(302, redirectUrl.toString());
      return;
    }

    if (!email || !password) {
      const reissued = createConsentRequest({
        clientId: consent.clientId,
        clientName: consent.clientName,
        redirectUri: consent.redirectUri,
        responseType: consent.responseType,
        requestedScopes: consent.requestedScopes,
        state: consent.state,
        codeChallenge: consent.codeChallenge,
        codeChallengeMethod: consent.codeChallengeMethod,
        resource: consent.resource,
      });
      res.status(401).type('html').send(
        renderConsentPage({
          consentId: reissued.id,
          clientName: reissued.clientName,
          redirectHost: redirectUrl.host,
          resourceUri: reissued.resource,
          scopes: reissued.requestedScopes,
          errorMessage: 'Enter your verified AgentOS email and password to approve.',
        }),
      );
      return;
    }

    const authResult = await verifyOwnerCredentials(email, password);
    if (!authResult.ok) {
      const reissued = createConsentRequest({
        clientId: consent.clientId,
        clientName: consent.clientName,
        redirectUri: consent.redirectUri,
        responseType: consent.responseType,
        requestedScopes: consent.requestedScopes,
        state: consent.state,
        codeChallenge: consent.codeChallenge,
        codeChallengeMethod: consent.codeChallengeMethod,
        resource: consent.resource,
      });
      res.status(401).type('html').send(
        renderConsentPage({
          consentId: reissued.id,
          clientName: reissued.clientName,
          redirectHost: redirectUrl.host,
          resourceUri: reissued.resource,
          scopes: reissued.requestedScopes,
          errorMessage: authResult.error,
        }),
      );
      return;
    }

    const grantedScopes = selectedScopesList.filter((s) => consent.requestedScopes.includes(s));
    const finalScopes = grantedScopes.length > 0 ? grantedScopes : consent.requestedScopes;

    const encryptedFbRefreshToken = authResult.refreshToken
      ? JSON.stringify(encryptSecret(authResult.refreshToken))
      : undefined;

    const code = createAuthorizationCode({
      clientId: consent.clientId,
      redirectUri: consent.redirectUri,
      codeChallenge: consent.codeChallenge,
      codeChallengeMethod: consent.codeChallengeMethod,
      scopes: finalScopes,
      resource: consent.resource,
      ownerUid: authResult.uid,
      ownerEmail: authResult.email,
      encryptedFbRefreshToken,
      projectIds: ['*'],
    });

    redirectUrl.searchParams.set('code', code);
    if (consent.state) redirectUrl.searchParams.set('state', consent.state);
    res.redirect(302, redirectUrl.toString());
  });

  return router;
}

const DynamicClientSchema = z.object({
  client_name: z.string().min(1).max(120).optional(),
  redirect_uris: z.array(z.string().min(8).max(400)).min(1).max(10),
  grant_types: z.array(z.string()).max(5).optional(),
  response_types: z.array(z.string()).max(3).optional(),
  token_endpoint_auth_method: z.enum(['none', 'client_secret_post', 'client_secret_basic']).optional(),
  scope: z.string().max(1000).optional(),
});

function parseBasicAuth(header: string | undefined): { clientId?: string; clientSecret?: string } {
  if (!header || !header.startsWith('Basic ')) return {};
  try {
    const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
    const idx = decoded.indexOf(':');
    if (idx < 0) return {};
    return {
      clientId: decodeURIComponent(decoded.slice(0, idx)),
      clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
    };
  } catch {
    return {};
  }
}

export function createOAuthApiRouter(): Router {
  const router = Router();
  router.use(
    createRateLimiter({
      windowMs: 60_000,
      maxRequests: 60,
      keyPrefix: 'oauth-api',
    }),
  );

  router.get('/metadata', (_req, res) => {
    res.json(buildAuthServerMetadata());
  });

  router.get('/authorize', (req, res) => {
    const qs = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    res.redirect(302, `/oauth/authorize${qs}`);
  });

  router.get('/clients', (_req, res) => {
    res.json({ clients: listRegisteredClients() });
  });

  // RFC 7591 Dynamic Client Registration (required by ChatGPT & Claude MCP connectors)
  router.post('/register', (req, res) => {
    const parsed = DynamicClientSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'invalid_client_metadata',
        error_description: 'Provide at least one valid redirect_uri.',
      });
      return;
    }

    for (const uri of parsed.data.redirect_uris) {
      if (!isValidRedirectUri(uri)) {
        res.status(400).json({
          error: 'invalid_redirect_uri',
          error_description: `Redirect URI "${uri}" must use HTTPS (or http://localhost).`,
        });
        return;
      }
    }

    const { client, plainClientSecret } = registerDynamicClient({
      clientName: parsed.data.client_name,
      redirectUris: parsed.data.redirect_uris,
      grantTypes: parsed.data.grant_types,
      responseTypes: parsed.data.response_types,
      tokenEndpointAuthMethod: parsed.data.token_endpoint_auth_method || 'none',
      scope: parsed.data.scope,
    });

    res.status(201).json({
      client_id: client.clientId,
      ...(plainClientSecret ? { client_secret: plainClientSecret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.clientName,
      redirect_uris: client.redirectUris,
      grant_types: client.grantTypes,
      response_types: client.responseTypes,
      token_endpoint_auth_method: client.tokenEndpointAuthMethod,
      ...(client.scope ? { scope: client.scope } : {}),
    });
  });

  // OAuth 2.1 Token Endpoint (supports form-urlencoded & JSON, PKCE S256, refresh_token rotation)
  router.post('/token', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const basic = parseBasicAuth(req.headers.authorization);
    const grantType = typeof body['grant_type'] === 'string' ? body['grant_type'] : '';
    const clientId = (typeof body['client_id'] === 'string' && body['client_id']) || basic.clientId || '';
    const clientSecret = (typeof body['client_secret'] === 'string' && body['client_secret']) || basic.clientSecret || undefined;

    const client = clientId ? getRegisteredClient(clientId) : null;
    if (!client) {
      res.status(401).json({ error: 'invalid_client', error_description: 'Client ID not registered.' });
      return;
    }

    if (!verifyClientSecret(client, clientSecret)) {
      res.status(401).json({ error: 'invalid_client', error_description: 'Invalid client credentials.' });
      return;
    }

    if (grantType === 'authorization_code') {
      const code = typeof body['code'] === 'string' ? body['code'] : '';
      const redirectUri = typeof body['redirect_uri'] === 'string' ? body['redirect_uri'] : '';
      const codeVerifier = typeof body['code_verifier'] === 'string' ? body['code_verifier'] : '';

      const authEntry = consumeAuthorizationCode(code);
      if (!authEntry) {
        res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code is invalid or expired.' });
        return;
      }
      if (authEntry.clientId !== client.clientId) {
        res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code was issued to a different client.' });
        return;
      }
      if (redirectUri && authEntry.redirectUri !== redirectUri) {
        res.status(400).json({ error: 'invalid_grant', error_description: 'redirect_uri does not match authorization request.' });
        return;
      }
      if (!verifyPkceS256(codeVerifier, authEntry.codeChallenge)) {
        res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE code_verifier verification failed.' });
        return;
      }

      const tokens = issueTokenPair({
        clientId: client.clientId,
        ownerUid: authEntry.ownerUid,
        ownerEmail: authEntry.ownerEmail,
        scopes: authEntry.scopes,
        projectIds: authEntry.projectIds,
        mode: getAppConfig().mode,
        encryptedFbRefreshToken: authEntry.encryptedFbRefreshToken,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.status(200).json({
        token_type: 'Bearer',
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
        expires_in: tokens.expiresInSec,
        scope: tokens.scope,
      });
      return;
    }

    if (grantType === 'refresh_token') {
      const refreshRaw = typeof body['refresh_token'] === 'string' ? body['refresh_token'] : '';
      const claims = validateRefreshToken(refreshRaw);
      if (!claims || claims.clientId !== client.clientId) {
        res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token is invalid, expired, or revoked.' });
        return;
      }

      // Rotate refresh token
      revokeAccessToken(refreshRaw);
      const tokens = issueTokenPair({
        clientId: client.clientId,
        ownerUid: claims.sub,
        ownerEmail: claims.email,
        scopes: claims.scopes,
        projectIds: claims.projectIds,
        mode: claims.mode,
        encryptedFbRefreshToken: claims.fbr,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.status(200).json({
        token_type: 'Bearer',
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
        expires_in: tokens.expiresInSec,
        scope: tokens.scope,
      });
      return;
    }

    res.status(400).json({ error: 'unsupported_grant_type', error_description: 'Supported grants: authorization_code, refresh_token.' });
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
      sub: valid.sub,
      scope: valid.scopes.join(' '),
      aud: valid.audience,
      iss: valid.issuer,
      exp: valid.exp,
      mode: valid.mode,
    });
  });

  return router;
}

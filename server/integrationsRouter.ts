import { Router } from 'express';
import { getAppConfig } from './config.ts';
import {
  PROVIDER_CATALOG,
  getProviderCatalogWithRuntimeStatus,
  isProviderEnvConfigured,
} from './connectors/catalog.ts';
import {
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  renderOAuthCallbackHtml,
} from './oauth/helpers.ts';
import { AGENTOS_TOOLS, ALL_OAUTH_SCOPES } from './mcp/toolRegistry.ts';

export function createIntegrationsRouter(): Router {
  const router = Router();

  router.get('/catalog', (_req, res) => {
    const cfg = getAppConfig();
    res.json({
      mode: cfg.mode,
      appBaseUrl: cfg.appBaseUrl,
      providers: getProviderCatalogWithRuntimeStatus(),
    });
  });

  router.get('/registry', (_req, res) => {
    res.json({
      protocolVersion: getAppConfig().mcpProtocolVersion,
      scopes: ALL_OAUTH_SCOPES,
      tools: AGENTOS_TOOLS,
    });
  });

  // Start OAuth flow for providers that support official OAuth API authorisation
  router.get('/oauth/:provider/start', (req, res) => {
    const providerId = String(req.params['provider'] || '');
    const provider = PROVIDER_CATALOG.find((p) => p.providerId === providerId);
    if (!provider) {
      res.status(404).json({ error: 'Unknown provider.' });
      return;
    }
    if (!provider.supportsDirectOAuth || !provider.callbackPath) {
      res.status(400).json({
        error: 'oauth_not_supported',
        message: `${provider.providerName} uses ${provider.authLabel}, not user OAuth. Configure server-side environment variables instead.`,
      });
      return;
    }
    if (!isProviderEnvConfigured(provider)) {
      res.status(400).json({
        error: 'provider_not_configured',
        mode: 'demo',
        missingEnvKeys: provider.envKeys,
        callbackUrl: `${getAppConfig().appBaseUrl}${provider.callbackPath}`,
        message: `Stage 1 Demo Mode: Set ${provider.envKeys.join(' and ')} in Render Environment Settings (or AI Studio Secrets) to enable live OAuth redirects.`,
      });
      return;
    }

    const { state, nonce } = createOAuthState(providerId);
    res.cookie(STATE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: provider.callbackPath,
      maxAge: 10 * 60 * 1000,
    });

    res.status(200).json({
      ready: true,
      providerId,
      state,
      callbackUrl: `${getAppConfig().appBaseUrl}${provider.callbackPath}`,
      requiredScopes: provider.requiredScopes,
      note: 'Stage 2 live provider authorization adapter endpoint ready.',
    });
  });

  // Exact registered OAuth callback handler pattern: /api/integrations/oauth/:provider/callback
  router.get(['/oauth/:provider/callback', '/oauth/:provider/callback/'], (req, res) => {
    const providerId = String(req.params['provider'] || '');
    const provider = PROVIDER_CATALOG.find((p) => p.providerId === providerId);
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const nonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    if (provider?.callbackPath) {
      res.clearCookie(STATE_COOKIE_NAME, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: provider.callbackPath,
      });
    }

    if (error || !consumeOAuthState(state, nonce)) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, error || 'Invalid or expired OAuth state.'));
      return;
    }

    res
      .status(200)
      .type('html')
      .send(renderOAuthCallbackHtml(true));
  });

  return router;
}

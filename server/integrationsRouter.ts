import { Router } from 'express';
import { getAppConfig } from './config.ts';
import {
  PROVIDER_CATALOG,
  type ProviderCatalogEntry,
} from './connectors/catalog.ts';
import {
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  createPkcePair,
  renderOAuthCallbackHtml,
} from './oauth/helpers.ts';
import { encryptSecret, decryptSecret, type EncryptedBlob } from './security/crypto.ts';
import {
  getUserCredential,
  listUserCredentialSummaries,
  saveUserCredential,
  verifyFirebaseBearerHeader,
  type VaultSecretFields,
} from './security/firestoreVault.ts';
import { AGENTOS_TOOLS, ALL_OAUTH_SCOPES } from './mcp/toolRegistry.ts';

function getEnvFallback(key: string): string {
  const val = process.env[key];
  if (!val || val.startsWith('MY_')) return '';
  return val.trim();
}

export function validateSafeStoreUrl(rawUrl: string): URL | null {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) ||
      host === '[::1]'
    ) {
      return null;
    }
    return u;
  } catch {
    return null;
  }
}

export function resolveProviderCreds(
  providerId: string,
  fields?: VaultSecretFields | null,
) {
  const f = fields || {};
  switch (providerId) {
    case 'github':
      return {
        clientId: f.clientId || getEnvFallback('GITHUB_CLIENT_ID'),
        clientSecret: f.clientSecret || getEnvFallback('GITHUB_CLIENT_SECRET'),
      };
    case 'google_workspace':
      return {
        clientId: f.clientId || getEnvFallback('GOOGLE_WORKSPACE_CLIENT_ID'),
        clientSecret: f.clientSecret || getEnvFallback('GOOGLE_WORKSPACE_CLIENT_SECRET'),
      };
    case 'youtube':
      return {
        clientId: f.clientId || getEnvFallback('YOUTUBE_CLIENT_ID'),
        clientSecret: f.clientSecret || getEnvFallback('YOUTUBE_CLIENT_SECRET'),
      };
    case 'wordpress':
      return {
        clientId: f.clientId || getEnvFallback('WORDPRESS_CLIENT_ID'),
        clientSecret: f.clientSecret || getEnvFallback('WORDPRESS_CLIENT_SECRET'),
      };
    case 'notion':
      return {
        clientId: f.clientId || getEnvFallback('NOTION_CLIENT_ID'),
        clientSecret: f.clientSecret || getEnvFallback('NOTION_CLIENT_SECRET'),
      };
    case 'slack':
      return {
        clientId: f.clientId || getEnvFallback('SLACK_CLIENT_ID'),
        clientSecret: f.clientSecret || getEnvFallback('SLACK_CLIENT_SECRET'),
      };
    case 'brevo':
      return {
        apiKey: f.apiKey || getEnvFallback('BREVO_API_KEY'),
      };
    case 'paystack':
      return {
        apiKey: f.apiKey || getEnvFallback('PAYSTACK_SECRET_KEY'),
      };
    case 'woocommerce':
      return {
        storeUrl: f.storeUrl || getEnvFallback('WOOCOMMERCE_STORE_URL'),
        consumerKey: f.consumerKey || getEnvFallback('WOOCOMMERCE_CONSUMER_KEY'),
        consumerSecret: f.consumerSecret || getEnvFallback('WOOCOMMERCE_CONSUMER_SECRET'),
      };
    default:
      return {};
  }
}

function buildAuthorizationUrl(
  provider: ProviderCatalogEntry,
  clientId: string,
  state: string,
  codeChallenge: string,
  redirectUri: string,
): string | null {
  switch (provider.providerId) {
    case 'github': {
      const u = new URL('https://github.com/login/oauth/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('scope', provider.requiredScopes.join(' '));
      u.searchParams.set('state', state);
      return u.toString();
    }
    case 'google_workspace':
    case 'youtube': {
      const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', ['openid', 'email', ...provider.requiredScopes].join(' '));
      u.searchParams.set('access_type', 'offline');
      u.searchParams.set('prompt', 'consent');
      u.searchParams.set('state', state);
      u.searchParams.set('code_challenge', codeChallenge);
      u.searchParams.set('code_challenge_method', 'S256');
      return u.toString();
    }
    case 'wordpress': {
      const u = new URL('https://public-api.wordpress.com/oauth2/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', 'global');
      u.searchParams.set('state', state);
      return u.toString();
    }
    case 'notion': {
      const u = new URL('https://api.notion.com/v1/oauth/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('owner', 'user');
      u.searchParams.set('state', state);
      return u.toString();
    }
    case 'slack': {
      const u = new URL('https://slack.com/oauth/v2/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('scope', provider.requiredScopes.join(','));
      u.searchParams.set('state', state);
      return u.toString();
    }
    default:
      return null;
  }
}

async function exchangeCodeForToken(
  provider: ProviderCatalogEntry,
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  codeVerifier?: string,
): Promise<{
  accessToken: string;
  refreshToken?: string;
  accountLabel: string;
  scopes: string[];
  metadata?: Record<string, string>;
}> {
  const signal = AbortSignal.timeout(10_000);

  if (provider.providerId === 'github') {
    const resp = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal,
    });
    const data = (await resp.json()) as {
      access_token?: string;
      scope?: string;
      error?: string;
      error_description?: string;
    };
    if (!resp.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || 'GitHub token exchange failed.');
    }
    let accountLabel = 'GitHub account';
    try {
      const userResp = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${data.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'AgentOS-MCP',
        },
        signal,
      });
      if (userResp.ok) {
        const userJson = (await userResp.json()) as { login?: string };
        if (userJson.login) accountLabel = `@${userJson.login}`;
      }
    } catch {
      // keep default
    }
    return {
      accessToken: data.access_token,
      accountLabel,
      scopes: data.scope ? data.scope.split(/[,\s]+/).filter(Boolean) : provider.requiredScopes,
    };
  }

  if (provider.providerId === 'google_workspace' || provider.providerId === 'youtube') {
    const isYt = provider.providerId === 'youtube';
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });
    if (codeVerifier) body.set('code_verifier', codeVerifier);

    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal,
    });
    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      scope?: string;
      error?: string;
      error_description?: string;
    };
    if (!resp.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || 'Google token exchange failed.');
    }
    let accountLabel = isYt ? 'YouTube Channel' : 'Google Workspace';
    try {
      const profileResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${data.access_token}` },
        signal,
      });
      if (profileResp.ok) {
        const profile = (await profileResp.json()) as { email?: string; name?: string };
        accountLabel = profile.email || profile.name || accountLabel;
      }
    } catch {
      // keep default
    }
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      accountLabel,
      scopes: data.scope ? data.scope.split(/\s+/).filter(Boolean) : provider.requiredScopes,
    };
  }

  if (provider.providerId === 'wordpress') {
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
      grant_type: 'authorization_code',
    });
    const resp = await fetch('https://public-api.wordpress.com/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal,
    });
    const data = (await resp.json()) as {
      access_token?: string;
      blog_id?: string | number;
      blog_url?: string;
      scope?: string;
      error?: string;
      error_description?: string;
    };
    if (!resp.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || 'WordPress.com token exchange failed.');
    }
    const metadata: Record<string, string> = {};
    if (data.blog_id) metadata.blogId = String(data.blog_id);
    if (data.blog_url) metadata.blogUrl = String(data.blog_url);
    return {
      accessToken: data.access_token,
      accountLabel: data.blog_url || `WordPress.com Site ${data.blog_id || ''}`.trim(),
      scopes: data.scope ? data.scope.split(/\s+/).filter(Boolean) : provider.requiredScopes,
      metadata,
    };
  }

  if (provider.providerId === 'notion') {
    const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
    const resp = await fetch('https://api.notion.com/v1/oauth/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }),
      signal,
    });
    const data = (await resp.json()) as {
      access_token?: string;
      workspace_name?: string;
      workspace_id?: string;
      error?: string;
      error_description?: string;
    };
    if (!resp.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || 'Notion token exchange failed.');
    }
    return {
      accessToken: data.access_token,
      accountLabel: data.workspace_name || 'Notion Workspace',
      scopes: provider.requiredScopes,
      metadata: data.workspace_id ? { workspaceId: data.workspace_id } : undefined,
    };
  }

  if (provider.providerId === 'slack') {
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    });
    const resp = await fetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal,
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      access_token?: string;
      scope?: string;
      team?: { name?: string; id?: string };
      error?: string;
    };
    if (!resp.ok || !data.ok || !data.access_token) {
      throw new Error(data.error || 'Slack token exchange failed.');
    }
    return {
      accessToken: data.access_token,
      accountLabel: data.team?.name || 'Slack Workspace',
      scopes: data.scope ? data.scope.split(',').filter(Boolean) : provider.requiredScopes,
      metadata: data.team?.id ? { teamId: data.team.id } : undefined,
    };
  }

  throw new Error(`Unsupported OAuth provider: ${provider.providerId}`);
}

async function testLiveProviderConnection(
  provider: ProviderCatalogEntry,
  fields: VaultSecretFields,
): Promise<{
  ok: boolean;
  accountLabel?: string;
  message: string;
}> {
  const signal = AbortSignal.timeout(10_000);
  const creds = resolveProviderCreds(provider.providerId, fields);

  if (provider.providerId === 'brevo') {
    const apiKey = creds.apiKey || '';
    if (!apiKey) return { ok: false, message: 'Save your Brevo API Key in Firestore first.' };
    const resp = await fetch('https://api.brevo.com/v3/account', {
      headers: { 'api-key': apiKey, Accept: 'application/json' },
      signal,
    });
    if (!resp.ok) return { ok: false, message: `Brevo rejected key (HTTP ${resp.status}).` };
    const json = (await resp.json()) as { email?: string; companyName?: string };
    return {
      ok: true,
      accountLabel: json.companyName || json.email || 'Brevo Account',
      message: 'Verified live Brevo API v3 connection.',
    };
  }

  if (provider.providerId === 'paystack') {
    const secret = creds.apiKey || '';
    if (!secret) return { ok: false, message: 'Save your Paystack Secret Key in Firestore first.' };
    const resp = await fetch('https://api.paystack.co/bank?perPage=1', {
      headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
      signal,
    });
    if (!resp.ok) return { ok: false, message: `Paystack rejected key (HTTP ${resp.status}).` };
    return {
      ok: true,
      accountLabel: secret.startsWith('sk_live_') ? 'Paystack Live' : 'Paystack Test',
      message: 'Verified live Paystack connection.',
    };
  }

  if (provider.providerId === 'woocommerce') {
    const storeUrlRaw = creds.storeUrl || '';
    const ck = creds.consumerKey || '';
    const cs = creds.consumerSecret || '';
    if (!storeUrlRaw || !ck || !cs) {
      return {
        ok: false,
        message: 'Save your Store URL, Consumer Key, and Consumer Secret in Firestore first.',
      };
    }
    const safeUrl = validateSafeStoreUrl(storeUrlRaw);
    if (!safeUrl) {
      return { ok: false, message: 'Store URL must be a public HTTPS URL.' };
    }
    const endpoint = new URL('/wp-json/wc/v3/products?per_page=1', safeUrl);
    const basic = Buffer.from(`${ck}:${cs}`, 'utf8').toString('base64');
    const resp = await fetch(endpoint.toString(), {
      headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' },
      signal,
    });
    if (!resp.ok) return { ok: false, message: `WooCommerce rejected credentials (HTTP ${resp.status}).` };
    return {
      ok: true,
      accountLabel: safeUrl.hostname,
      message: `Verified WooCommerce REST API on ${safeUrl.hostname}.`,
    };
  }

  if (provider.providerId === 'wordpress' && fields.wpSiteUrl && fields.wpUsername && fields.wpAppPassword) {
    const safeSite = validateSafeStoreUrl(fields.wpSiteUrl);
    if (!safeSite) {
      return { ok: false, message: 'WordPress Site URL must be a public HTTPS URL (e.g. https://yourdomain.com).' };
    }
    const cleanPass = fields.wpAppPassword.replace(/\s+/g, '');
    const basic = Buffer.from(`${fields.wpUsername.trim()}:${cleanPass}`, 'utf8').toString('base64');
    const endpoint = new URL('/wp-json/wp/v2/users/me', safeSite);
    const resp = await fetch(endpoint.toString(), {
      headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' },
      signal,
    });
    if (!resp.ok) {
      return {
        ok: false,
        message: `WordPress rejected Application Password (HTTP ${resp.status}). Verify your Site URL, WordPress Username, and Application Password (from WP Admin → Users → Profile → Application Passwords).`,
      };
    }
    const me = (await resp.json()) as { name?: string; slug?: string };
    return {
      ok: true,
      accountLabel: `${me.name || fields.wpUsername} @ ${safeSite.hostname}`,
      message: `Verified self-hosted WordPress REST API on ${safeSite.hostname}.`,
    };
  }

  const accessToken = fields.oauthAccessToken || '';
  if (!accessToken) {
    return {
      ok: false,
      message:
        provider.providerId === 'wordpress'
          ? 'Save either your WordPress.com OAuth App ID/Secret (and click Authorize with OAuth), OR save your Self-Hosted WordPress Site URL, Username, and Application Password.'
          : `Save your ${provider.providerName} Developer OAuth Client ID & Client Secret (NOT your email/password), then click Authorize with OAuth.`,
    };
  }

  if (provider.providerId === 'github') {
    const resp = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'AgentOS-MCP',
      },
      signal,
    });
    if (!resp.ok) return { ok: false, message: `GitHub token check failed (HTTP ${resp.status}).` };
    const u = (await resp.json()) as { login?: string };
    return { ok: true, accountLabel: u.login ? `@${u.login}` : 'GitHub', message: 'GitHub OAuth token is active.' };
  }

  if (provider.providerId === 'google_workspace') {
    const resp = await fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });
    if (!resp.ok) return { ok: false, message: `Google Workspace token check failed (HTTP ${resp.status}).` };
    return { ok: true, message: 'Google Workspace OAuth token is active.' };
  }

  if (provider.providerId === 'youtube') {
    const resp = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });
    if (!resp.ok) return { ok: false, message: `YouTube token check failed (HTTP ${resp.status}).` };
    const j = (await resp.json()) as { items?: Array<{ snippet?: { title?: string } }> };
    const ch = j.items?.[0]?.snippet?.title;
    return { ok: true, accountLabel: ch || 'YouTube Channel', message: 'YouTube OAuth token is active.' };
  }

  if (provider.providerId === 'wordpress') {
    const resp = await fetch('https://public-api.wordpress.com/rest/v1.1/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });
    if (!resp.ok) return { ok: false, message: `WordPress.com token check failed (HTTP ${resp.status}).` };
    return { ok: true, message: 'WordPress.com OAuth token is active.' };
  }

  if (provider.providerId === 'notion') {
    const resp = await fetch('https://api.notion.com/v1/users/me', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Notion-Version': '2022-06-28',
      },
      signal,
    });
    if (!resp.ok) return { ok: false, message: `Notion token check failed (HTTP ${resp.status}).` };
    return { ok: true, message: 'Notion OAuth token is active.' };
  }

  if (provider.providerId === 'slack') {
    const resp = await fetch('https://slack.com/api/auth.test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });
    const j = (await resp.json()) as { ok?: boolean; team?: string; error?: string };
    if (!resp.ok || !j.ok) return { ok: false, message: `Slack check failed (${j.error || resp.status}).` };
    return { ok: true, accountLabel: j.team || 'Slack Workspace', message: 'Slack OAuth token is active.' };
  }

  return { ok: false, message: 'Verification not implemented for this provider.' };
}

export function createIntegrationsRouter(): Router {
  const router = Router();

  router.get('/catalog', (_req, res) => {
    const cfg = getAppConfig();
    res.json({
      mode: cfg.mode,
      appBaseUrl: cfg.appBaseUrl,
      providers: PROVIDER_CATALOG.map((entry) => ({
        ...entry,
        envConfigured: false,
        runtimeStatus: 'not_configured',
      })),
    });
  });

  // Per-user live integration statuses fetched from that signed-in user's Firestore vault
  router.get('/status', async (req, res) => {
    const cfg = getAppConfig();
    const authUser = await verifyFirebaseBearerHeader(req.headers.authorization);
    const summariesMap = new Map<string, Awaited<ReturnType<typeof listUserCredentialSummaries>>[number]>();
    if (authUser) {
      try {
        const list = await listUserCredentialSummaries(authUser.uid, authUser.idToken);
        for (const item of list) summariesMap.set(item.providerId, item);
      } catch {
        // leave empty on transient error
      }
    }

    const statuses: Record<string, {
      envConfigured: boolean;
      connected: boolean;
      configuredFields: string[];
      clientIdPreview: string | null;
      storeUrl: string | null;
      accountLabel: string | null;
      lastVerifiedAt: string | null;
      callbackUrl: string | null;
    }> = {};

    for (const entry of PROVIDER_CATALOG) {
      const s = summariesMap.get(entry.providerId);
      const hasOAuthPair = Boolean(
        s?.configuredFields.includes('clientId') && s?.configuredFields.includes('clientSecret'),
      );
      const hasSelfHostedWp =
        entry.providerId === 'wordpress' &&
        Boolean(
          s?.configuredFields.includes('wpSiteUrl') &&
            s?.configuredFields.includes('wpUsername') &&
            s?.configuredFields.includes('wpAppPassword'),
        );
      const hasApiCreds =
        entry.providerId === 'woocommerce'
          ? Boolean(
              s?.configuredFields.includes('storeUrl') &&
                s?.configuredFields.includes('consumerKey') &&
                s?.configuredFields.includes('consumerSecret'),
            )
          : Boolean(s?.configuredFields.includes('apiKey'));

      statuses[entry.providerId] = {
        envConfigured: entry.supportsDirectOAuth ? (hasOAuthPair || hasSelfHostedWp) : hasApiCreds,
        connected: Boolean(
          s?.oauthConnected ||
            (hasSelfHostedWp && s?.lastVerifiedAt) ||
            (!entry.supportsDirectOAuth && hasApiCreds && s?.lastVerifiedAt),
        ),
        configuredFields: s?.configuredFields || [],
        clientIdPreview: s?.clientIdPreview || null,
        storeUrl: s?.storeUrl || null,
        accountLabel: s?.accountLabel || null,
        lastVerifiedAt: s?.lastVerifiedAt || null,
        callbackUrl: entry.callbackPath ? `${cfg.appBaseUrl}${entry.callbackPath}` : null,
      };
    }

    res.json({ mode: cfg.mode, appBaseUrl: cfg.appBaseUrl, uid: authUser?.uid || null, statuses });
  });

  router.get('/registry', (_req, res) => {
    res.json({
      protocolVersion: getAppConfig().mcpProtocolVersion,
      scopes: ALL_OAUTH_SCOPES,
      tools: AGENTOS_TOOLS,
    });
  });

  // Start real outbound OAuth popup flow using the signed-in user's Firestore credentials
  router.post('/oauth/:provider/start', async (req, res) => {
    const authUser = await verifyFirebaseBearerHeader(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'unauthorized', message: 'Sign in with a verified account first.' });
      return;
    }

    const providerId = String(req.params['provider'] || '');
    const provider = PROVIDER_CATALOG.find((p) => p.providerId === providerId);
    if (!provider) {
      res.status(404).json({ error: 'Unknown provider.' });
      return;
    }
    if (!provider.supportsDirectOAuth || !provider.callbackPath) {
      res.status(400).json({
        error: 'oauth_not_supported',
        message: `${provider.providerName} uses ${provider.authLabel}. Save your API keys below and click Test Live Connection.`,
      });
      return;
    }

    try {
      const userCred = await getUserCredential(authUser.uid, providerId, authUser.idToken);
      const creds = resolveProviderCreds(providerId, userCred?.fields);
      const callbackUrl = `${getAppConfig().appBaseUrl}${provider.callbackPath}`;

      if (!creds.clientId || !creds.clientSecret) {
        res.status(400).json({
          error: 'provider_not_configured',
          callbackUrl,
          message: `Enter and save your ${provider.providerName} Developer OAuth Client ID and Client Secret first.`,
        });
        return;
      }

      if (creds.clientId.includes('@')) {
        res.status(400).json({
          error: 'invalid_client_id',
          message: 'Saved Client ID looks like an email address. Replace it with a real OAuth App Client ID from the provider’s Developer Console (NOT your login email/password).',
        });
        return;
      }

      if (
        (providerId === 'google_workspace' || providerId === 'youtube') &&
        !creds.clientId.endsWith('.apps.googleusercontent.com')
      ) {
        res.status(400).json({
          error: 'invalid_client_id',
          message: 'Google OAuth Client ID must end with ".apps.googleusercontent.com". Create a Web OAuth Client in Google Cloud Console → APIs & Services → Credentials.',
        });
        return;
      }

      if (providerId === 'wordpress' && !/^\d+$/.test(creds.clientId)) {
        res.status(400).json({
          error: 'invalid_client_id',
          message: 'WordPress.com OAuth Client ID must be a numeric App ID from developer.wordpress.com/apps/. For self-hosted WordPress sites, use the "Self-Hosted (App Password)" tab.',
        });
        return;
      }

      const { verifier, challenge } = createPkcePair();
      const encryptedIdToken = JSON.stringify(encryptSecret(authUser.idToken));
      const { state, nonce } = createOAuthState(
        providerId,
        verifier,
        challenge,
        authUser.uid,
        encryptedIdToken,
      );
      const authUrl = buildAuthorizationUrl(provider, creds.clientId, state, challenge, callbackUrl);
      if (!authUrl) {
        res.status(500).json({ error: 'auth_url_failed', message: 'Unable to build authorization URL.' });
        return;
      }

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
        url: authUrl,
        callbackUrl,
        requiredScopes: provider.requiredScopes,
      });
    } catch (err) {
      res.status(500).json({
        error: 'start_failed',
        message: err instanceof Error ? err.message : 'Unable to start OAuth flow.',
      });
    }
  });

  // Exact registered OAuth callback handler pattern (saves exchanged tokens into THAT user's Firestore vault!)
  router.get(['/oauth/:provider/callback', '/oauth/:provider/callback/'], async (req, res) => {
    const providerId = String(req.params['provider'] || '');
    const provider = PROVIDER_CATALOG.find((p) => p.providerId === providerId);
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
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

    if (!provider || !provider.callbackPath) {
      res.status(400).type('html').send(renderOAuthCallbackHtml(false, 'Unknown OAuth provider.'));
      return;
    }

    if (error) {
      res.status(400).type('html').send(renderOAuthCallbackHtml(false, `Provider returned error: ${error}`));
      return;
    }

    const pending = consumeOAuthState(state, nonce);
    if (!pending || pending.provider !== provider.providerId || !code || !pending.ownerUid || !pending.encryptedIdToken) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, 'Invalid or expired OAuth state. Please try connecting again.'));
      return;
    }

    try {
      const fbIdToken = decryptSecret(JSON.parse(pending.encryptedIdToken) as EncryptedBlob);
      const userCred = await getUserCredential(pending.ownerUid, providerId, fbIdToken);
      const creds = resolveProviderCreds(providerId, userCred?.fields);
      if (!creds.clientId || !creds.clientSecret) {
        throw new Error(`Missing saved Client ID or Client Secret for ${provider.providerName}.`);
      }

      const callbackUrl = `${getAppConfig().appBaseUrl}${provider.callbackPath}`;
      const exchanged = await exchangeCodeForToken(
        provider,
        creds.clientId,
        creds.clientSecret,
        code,
        callbackUrl,
        pending.codeVerifier,
      );

      await saveUserCredential(pending.ownerUid, provider.providerId, fbIdToken, {
        fieldsPatch: {
          oauthAccessToken: exchanged.accessToken,
          ...(exchanged.refreshToken ? { oauthRefreshToken: exchanged.refreshToken } : {}),
          ...(exchanged.metadata ? { metadata: exchanged.metadata } : {}),
        },
        oauthConnected: true,
        accountLabel: exchanged.accountLabel,
        scopes: exchanged.scopes,
        lastVerifiedAt: new Date().toISOString(),
      });

      res.status(200).type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Token exchange failed.';
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, msg));
    }
  });

  // Live connection test using the signed-in user's Firestore credentials
  router.post('/:provider/test', async (req, res) => {
    const authUser = await verifyFirebaseBearerHeader(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ ok: false, message: 'Sign in with a verified account first.' });
      return;
    }
    const providerId = String(req.params['provider'] || '');
    const provider = PROVIDER_CATALOG.find((p) => p.providerId === providerId);
    if (!provider) {
      res.status(404).json({ ok: false, message: 'Unknown provider.' });
      return;
    }
    try {
      const userCred = await getUserCredential(authUser.uid, providerId, authUser.idToken);
      const result = await testLiveProviderConnection(provider, userCred?.fields || {});
      if (result.ok) {
        await saveUserCredential(authUser.uid, providerId, authUser.idToken, {
          oauthConnected: provider.supportsDirectOAuth ? Boolean(userCred?.oauthConnected) : true,
          accountLabel: result.accountLabel || userCred?.accountLabel || provider.providerName,
          lastVerifiedAt: new Date().toISOString(),
        });
      }
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Live verification failed.',
      });
    }
  });

  // Disconnect OAuth tokens for the signed-in user while keeping their Client ID/Secret saved
  router.post('/:provider/disconnect', async (req, res) => {
    const authUser = await verifyFirebaseBearerHeader(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ ok: false, message: 'Sign in with a verified account first.' });
      return;
    }
    const providerId = String(req.params['provider'] || '');
    try {
      await saveUserCredential(authUser.uid, providerId, authUser.idToken, {
        replaceOAuthTokens: true,
        oauthConnected: false,
        accountLabel: '',
        lastVerifiedAt: new Date().toISOString(),
      });
      res.status(200).json({ ok: true });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to disconnect.',
      });
    }
  });

  return router;
}

import crypto from 'node:crypto';
import { getAppConfig } from '../config.ts';
import { sha256Hex, timingSafeEqualStr } from '../security/crypto.ts';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const MAX_AUTH_CODES = 1000;
const CONSENT_TTL_MS = 10 * 60 * 1000;
const MAX_CONSENTS = 1000;
const MAX_CLIENTS = 500;
const ACCESS_TOKEN_TTL_SEC = 60 * 60; // 1 hour
const REFRESH_TOKEN_TTL_SEC = 30 * 24 * 60 * 60; // 30 days
const MAX_REVOKED_JTIS = 5000;

interface PendingStateEntry {
  nonceHash: string;
  codeVerifier?: string;
  codeChallenge?: string;
  provider?: string;
  ownerUid?: string;
  encryptedIdToken?: string;
  expiresAt: number;
}

export interface RegisteredOAuthClient {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  tokenEndpointAuthMethod: 'none' | 'client_secret_post' | 'client_secret_basic';
  scope: string;
  createdAt: string;
}

export interface ConsentRequestEntry {
  id: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  responseType: string;
  requestedScopes: string[];
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  expiresAt: number;
}

export interface AuthCodeEntry {
  code: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scopes: string[];
  resource: string;
  ownerUid: string;
  ownerEmail: string;
  encryptedFbRefreshToken?: string;
  projectIds: string[];
  expiresAt: number;
}

export interface VerifiedTokenClaims {
  typ: 'access' | 'refresh';
  jti: string;
  sub: string;
  email: string;
  clientId: string;
  scopes: string[];
  projectIds: string[];
  audience: string;
  issuer: string;
  iat: number;
  exp: number;
  mode: 'demo' | 'live';
  fbr?: string;
}

const globalOAuth = globalThis as typeof globalThis & {
  __agentOsPendingStates?: Map<string, PendingStateEntry>;
  __agentOsOAuthClients?: Map<string, RegisteredOAuthClient>;
  __agentOsConsentRequests?: Map<string, ConsentRequestEntry>;
  __agentOsAuthCodes?: Map<string, AuthCodeEntry>;
  __agentOsRevokedJtis?: Set<string>;
  __agentOsSigningSecret?: Buffer;
};

const pendingStates = (globalOAuth.__agentOsPendingStates ??= new Map());
const oauthClients = (globalOAuth.__agentOsOAuthClients ??= new Map());
const consentRequests = (globalOAuth.__agentOsConsentRequests ??= new Map());
const authCodes = (globalOAuth.__agentOsAuthCodes ??= new Map());
const revokedJtis = (globalOAuth.__agentOsRevokedJtis ??= new Set());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';

function getSigningKey(): Buffer {
  const raw = process.env['OAUTH_ENCRYPTION_KEY'];
  if (raw && raw.trim().length > 0) {
    return crypto.createHash('sha256').update(`agentos-oauth-sig:${raw.trim()}`, 'utf8').digest();
  }
  if (!globalOAuth.__agentOsSigningSecret) {
    globalOAuth.__agentOsSigningSecret = crypto.randomBytes(32);
  }
  return globalOAuth.__agentOsSigningSecret;
}

function pruneMap<T extends { expiresAt: number }>(map: Map<string, T>, maxEntries: number): void {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (v.expiresAt <= now) map.delete(k);
  }
  while (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

export function isAllowedOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  return getAppConfig().allowedOrigins.includes(originHeader);
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function verifyPkceS256(verifier: string, expectedChallenge: string): boolean {
  if (!verifier || !expectedChallenge) return false;
  const computed = crypto.createHash('sha256').update(verifier).digest('base64url');
  return timingSafeEqualStr(computed, expectedChallenge);
}

export function createOAuthState(
  provider?: string,
  codeVerifier?: string,
  codeChallenge?: string,
  ownerUid?: string,
  encryptedIdToken?: string,
): { state: string; nonce: string } {
  pruneMap(pendingStates, MAX_PENDING_STATES);
  const state = crypto.randomBytes(24).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    provider,
    codeVerifier,
    codeChallenge,
    ownerUid,
    encryptedIdToken,
    expiresAt: Date.now() + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): PendingStateEntry | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;
  if (!timingSafeEqualStr(entry.nonceHash, sha256Hex(cookieNonce))) return null;
  return entry;
}

// -----------------------------------------------------------------------------
// RFC 7591 Dynamic Client Registration
// -----------------------------------------------------------------------------
export function isValidRedirectUri(rawUri: string): boolean {
  try {
    const parsed = new URL(rawUri);
    if (parsed.username || parsed.password || parsed.hash) return false;
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function registerDynamicClient(params: {
  clientName?: string;
  redirectUris: string[];
  grantTypes?: string[];
  responseTypes?: string[];
  tokenEndpointAuthMethod?: 'none' | 'client_secret_post' | 'client_secret_basic';
  scope?: string;
}): { client: RegisteredOAuthClient; plainClientSecret: string | null } {
  while (oauthClients.size >= MAX_CLIENTS) {
    const oldest = oauthClients.keys().next().value;
    if (!oldest) break;
    oauthClients.delete(oldest);
  }
  const authMethod = params.tokenEndpointAuthMethod || 'none';
  const clientId = `agos_cli_${crypto.randomBytes(14).toString('base64url')}`;
  const plainClientSecret = authMethod === 'none' ? null : `agos_sec_${crypto.randomBytes(24).toString('base64url')}`;

  const client: RegisteredOAuthClient = {
    clientId,
    clientSecretHash: plainClientSecret ? sha256Hex(plainClientSecret) : null,
    clientName: (params.clientName || 'MCP OAuth Client').slice(0, 120),
    redirectUris: params.redirectUris.slice(0, 10),
    grantTypes: (params.grantTypes && params.grantTypes.length > 0 ? params.grantTypes : ['authorization_code', 'refresh_token']).slice(0, 5),
    responseTypes: (params.responseTypes && params.responseTypes.length > 0 ? params.responseTypes : ['code']).slice(0, 3),
    tokenEndpointAuthMethod: authMethod,
    scope: params.scope || '',
    createdAt: new Date().toISOString(),
  };

  oauthClients.set(clientId, client);
  return { client, plainClientSecret };
}

export function getRegisteredClient(clientId: string): RegisteredOAuthClient | null {
  return oauthClients.get(clientId) || null;
}

export function listRegisteredClients(): Array<Omit<RegisteredOAuthClient, 'clientSecretHash'>> {
  return Array.from(oauthClients.values()).map(({ clientSecretHash: _ignored, ...safe }) => safe);
}

export function verifyClientSecret(client: RegisteredOAuthClient, providedSecret: string | undefined): boolean {
  if (client.tokenEndpointAuthMethod === 'none') return true;
  if (!client.clientSecretHash || !providedSecret) return false;
  return timingSafeEqualStr(client.clientSecretHash, sha256Hex(providedSecret));
}

// -----------------------------------------------------------------------------
// Consent Request & Authorization Codes
// -----------------------------------------------------------------------------
export function createConsentRequest(data: Omit<ConsentRequestEntry, 'id' | 'expiresAt'>): ConsentRequestEntry {
  pruneMap(consentRequests, MAX_CONSENTS);
  const id = crypto.randomBytes(24).toString('hex');
  const entry: ConsentRequestEntry = {
    ...data,
    id,
    expiresAt: Date.now() + CONSENT_TTL_MS,
  };
  consentRequests.set(id, entry);
  return entry;
}

export function consumeConsentRequest(id: string | undefined): ConsentRequestEntry | null {
  if (!id) return null;
  const entry = consentRequests.get(id);
  if (!entry) return null;
  consentRequests.delete(id);
  if (entry.expiresAt <= Date.now()) return null;
  return entry;
}

export function createAuthorizationCode(data: Omit<AuthCodeEntry, 'code' | 'expiresAt'>): string {
  pruneMap(authCodes, MAX_AUTH_CODES);
  const code = `agos_code_${crypto.randomBytes(24).toString('base64url')}`;
  authCodes.set(code, {
    ...data,
    code,
    expiresAt: Date.now() + AUTH_CODE_TTL_MS,
  });
  return code;
}

export function consumeAuthorizationCode(code: string | undefined): AuthCodeEntry | null {
  if (!code) return null;
  const entry = authCodes.get(code);
  if (!entry) return null;
  authCodes.delete(code);
  if (entry.expiresAt <= Date.now()) return null;
  return entry;
}

// -----------------------------------------------------------------------------
// Stateless Signed OAuth 2.1 Tokens (survive Render spin-downs when OAUTH_ENCRYPTION_KEY is set)
// -----------------------------------------------------------------------------
function signToken(claims: VerifiedTokenClaims): string {
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getSigningKey())
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return `agos_${payloadB64}.${sigB64}`;
}

function verifyTokenSignature(rawToken: string): VerifiedTokenClaims | null {
  if (!rawToken || !rawToken.startsWith('agos_')) return null;
  const body = rawToken.slice(5);
  const dotIdx = body.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = body.slice(0, dotIdx);
  const sigB64 = body.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(payloadB64, 'utf8')
    .digest('base64url');
  if (!timingSafeEqualStr(sigB64, expectedSig)) return null;

  try {
    const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as VerifiedTokenClaims;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!claims || typeof claims.jti !== 'string' || typeof claims.exp !== 'number') return null;
    if (claims.exp <= nowSec) return null;
    if (revokedJtis.has(claims.jti)) return null;
    return claims;
  } catch {
    return null;
  }
}

export function issueTokenPair(params: {
  clientId: string;
  ownerUid: string;
  ownerEmail: string;
  scopes: string[];
  projectIds: string[];
  mode?: 'demo' | 'live';
  encryptedFbRefreshToken?: string;
}): {
  accessToken: string;
  refreshToken: string;
  expiresInSec: number;
  expiresAt: string;
  scope: string;
} {
  const cfg = getAppConfig();
  const nowSec = Math.floor(Date.now() / 1000);
  const mode = params.mode || cfg.mode;

  const accessClaims: VerifiedTokenClaims = {
    typ: 'access',
    jti: crypto.randomBytes(12).toString('hex'),
    sub: params.ownerUid,
    email: params.ownerEmail,
    clientId: params.clientId,
    scopes: params.scopes,
    projectIds: params.projectIds,
    audience: cfg.mcpResourceUri,
    issuer: cfg.oauthIssuer,
    iat: nowSec,
    exp: nowSec + ACCESS_TOKEN_TTL_SEC,
    mode,
    ...(params.encryptedFbRefreshToken ? { fbr: params.encryptedFbRefreshToken } : {}),
  };

  const refreshClaims: VerifiedTokenClaims = {
    ...accessClaims,
    typ: 'refresh',
    jti: crypto.randomBytes(12).toString('hex'),
    exp: nowSec + REFRESH_TOKEN_TTL_SEC,
  };

  return {
    accessToken: signToken(accessClaims),
    refreshToken: signToken(refreshClaims),
    expiresInSec: ACCESS_TOKEN_TTL_SEC,
    expiresAt: new Date(accessClaims.exp * 1000).toISOString(),
    scope: params.scopes.join(' '),
  };
}

export function validateBearerToken(rawToken: string): VerifiedTokenClaims | null {
  const cfg = getAppConfig();
  const claims = verifyTokenSignature(rawToken);
  if (!claims) return null;
  if (claims.typ !== 'access') return null;
  if (claims.audience !== cfg.mcpResourceUri) return null;
  if (claims.issuer !== cfg.oauthIssuer) return null;
  return claims;
}

export function validateRefreshToken(rawToken: string): VerifiedTokenClaims | null {
  const cfg = getAppConfig();
  const claims = verifyTokenSignature(rawToken);
  if (!claims) return null;
  if (claims.typ !== 'refresh') return null;
  if (claims.issuer !== cfg.oauthIssuer) return null;
  return claims;
}

export function revokeAccessToken(rawToken: string): boolean {
  const claims = verifyTokenSignature(rawToken);
  if (!claims) return false;
  if (revokedJtis.size >= MAX_REVOKED_JTIS) {
    const oldest = revokedJtis.values().next().value;
    if (oldest) revokedJtis.delete(oldest);
  }
  revokedJtis.add(claims.jti);
  return true;
}

// -----------------------------------------------------------------------------
// Firebase Owner Identity Verification (REST — zero private key required!)
// -----------------------------------------------------------------------------
export async function verifyOwnerCredentials(
  email: string,
  password: string,
): Promise<
  | { ok: true; uid: string; email: string; idToken: string; refreshToken: string }
  | { ok: false; error: string }
> {
  const cfg = getAppConfig();
  if (!cfg.firebaseWebApiKey) {
    return { ok: false, error: 'Firebase Web API key is not configured on the server.' };
  }
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(cfg.firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    );
    const data = (await resp.json()) as {
      localId?: string;
      email?: string;
      idToken?: string;
      refreshToken?: string;
      error?: { message?: string };
    };
    if (!resp.ok || !data.idToken || !data.localId || !data.email) {
      const msg = data.error?.message || 'INVALID_LOGIN_CREDENTIALS';
      if (msg.includes('INVALID') || msg.includes('PASSWORD') || msg.includes('EMAIL_NOT_FOUND')) {
        return { ok: false, error: 'Invalid email or password.' };
      }
      if (msg.includes('OPERATION_NOT_ALLOWED')) {
        return { ok: false, error: 'Enable Email/Password sign-in in Firebase Console first.' };
      }
      return { ok: false, error: 'Sign-in failed. Please verify your credentials.' };
    }

    // Look up verified status
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: data.idToken }),
      },
    );
    const lookupData = (await lookupRes.json()) as {
      users?: Array<{ emailVerified?: boolean; email?: string; localId?: string }>;
    };
    const fbUser = lookupData.users?.[0];
    if (!fbUser?.emailVerified) {
      return { ok: false, error: 'Your Firebase email address must be verified before authorizing MCP clients.' };
    }

    if (
      cfg.allowedOwnerEmails.length > 0 &&
      !cfg.allowedOwnerEmails.includes(data.email.toLowerCase())
    ) {
      return { ok: false, error: 'This account is not permitted to authorize MCP clients on this server.' };
    }

    return {
      ok: true,
      uid: data.localId,
      email: data.email,
      idToken: data.idToken,
      refreshToken: data.refreshToken || '',
    };
  } catch {
    return { ok: false, error: 'Unable to reach Firebase Authentication right now.' };
  }
}

export function renderOAuthCallbackHtml(success: boolean, message?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: message || 'Authorisation failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const text = success
    ? 'Connection authorised successfully. This window will close automatically.'
    : 'Authorisation did not complete. Please close this window and try again.';
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>AgentOS OAuth Callback</title></head>
  <body style="font-family:system-ui,-apple-system,sans-serif;padding:32px;color:#0f172a;background:#f8fafc;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${text}</p>
  </body>
</html>`;
}

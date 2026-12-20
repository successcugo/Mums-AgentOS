import crypto from 'node:crypto';
import { getAppConfig } from '../config.ts';
import { sha256Hex, timingSafeEqualStr } from '../security/crypto.ts';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour short-lived tokens
const MAX_ISSUED_TOKENS = 2000;

interface PendingStateEntry {
  nonceHash: string;
  codeChallenge?: string;
  provider?: string;
  expiresAt: number;
}

export interface IssuedAccessToken {
  tokenHash: string;
  clientId: string;
  scopes: string[];
  projectIds: string[];
  audience: string;
  issuer: string;
  mode: 'demo' | 'live';
  revoked: boolean;
  expiresAt: number;
}

const globalOAuth = globalThis as typeof globalThis & {
  __agentOsPendingStates?: Map<string, PendingStateEntry>;
  __agentOsIssuedTokens?: Map<string, IssuedAccessToken>;
};

const pendingStates = (globalOAuth.__agentOsPendingStates ??= new Map());
const issuedTokens = (globalOAuth.__agentOsIssuedTokens ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';

export function isAllowedOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  const cfg = getAppConfig();
  return cfg.allowedOrigins.includes(originHeader);
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function verifyPkceS256(verifier: string, expectedChallenge: string): boolean {
  const computed = crypto.createHash('sha256').update(verifier).digest('base64url');
  return timingSafeEqualStr(computed, expectedChallenge);
}

export function createOAuthState(provider?: string, codeChallenge?: string): {
  state: string;
  nonce: string;
} {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(24).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    provider,
    codeChallenge,
    expiresAt: now + STATE_TTL_MS,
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

export function mintDemoAccessToken(params: {
  clientId: string;
  scopes: string[];
  projectIds: string[];
}): { accessToken: string; expiresInSec: number; expiresAt: string } {
  const cfg = getAppConfig();
  const now = Date.now();
  for (const [k, v] of issuedTokens.entries()) {
    if (v.expiresAt <= now || v.revoked) issuedTokens.delete(k);
  }
  while (issuedTokens.size >= MAX_ISSUED_TOKENS) {
    const oldest = issuedTokens.keys().next().value;
    if (!oldest) break;
    issuedTokens.delete(oldest);
  }

  const rawToken = `agos_demo_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = sha256Hex(rawToken);
  const expiresAtMs = now + TOKEN_TTL_MS;
  issuedTokens.set(tokenHash, {
    tokenHash,
    clientId: params.clientId,
    scopes: params.scopes,
    projectIds: params.projectIds,
    audience: cfg.mcpResourceUri,
    issuer: cfg.oauthIssuer,
    mode: 'demo',
    revoked: false,
    expiresAt: expiresAtMs,
  });

  return {
    accessToken: rawToken,
    expiresInSec: Math.floor(TOKEN_TTL_MS / 1000),
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export function validateBearerToken(rawToken: string): IssuedAccessToken | null {
  const cfg = getAppConfig();
  const tokenHash = sha256Hex(rawToken);
  const entry = issuedTokens.get(tokenHash);
  if (!entry) return null;
  if (entry.revoked || entry.expiresAt <= Date.now()) return null;
  if (entry.audience !== cfg.mcpResourceUri) return null;
  if (entry.issuer !== cfg.oauthIssuer) return null;
  return entry;
}

export function revokeAccessToken(rawToken: string): boolean {
  const tokenHash = sha256Hex(rawToken);
  const entry = issuedTokens.get(tokenHash);
  if (!entry) return false;
  entry.revoked = true;
  return true;
}

export function renderOAuthCallbackHtml(success: boolean, message?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: message || 'Authorisation failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const text = success
    ? 'Authorisation completed. You can close this window.'
    : 'Authorisation did not complete. Please close this window and try again.';
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>AgentOS OAuth Callback</title></head>
  <body>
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

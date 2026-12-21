import fs from 'node:fs';
import path from 'node:path';
import { getAppConfig } from '../config.ts';
import { encryptSecret, decryptSecret, type EncryptedBlob } from './crypto.ts';

export interface VaultSecretFields {
  clientId?: string;
  clientSecret?: string;
  apiKey?: string;
  consumerKey?: string;
  consumerSecret?: string;
  storeUrl?: string;
  wpSiteUrl?: string;
  wpUsername?: string;
  wpAppPassword?: string;
  oauthAccessToken?: string;
  oauthRefreshToken?: string;
  metadata?: Record<string, string>;
}

export interface DecryptedUserCredential {
  ownerId: string;
  providerId: string;
  fields: VaultSecretFields;
  configuredFields: string[];
  oauthConnected: boolean;
  accountLabel: string;
  scopes: string[];
  lastVerifiedAt: string;
  updatedAt?: string;
}

export interface UserCredentialSummary {
  providerId: string;
  configured: boolean;
  configuredFields: string[];
  oauthConnected: boolean;
  accountLabel: string | null;
  scopes: string[];
  lastVerifiedAt: string | null;
  storeUrl: string | null;
  clientIdPreview: string | null;
  updatedAt: string | null;
}

interface FirestoreDbTarget {
  projectId: string;
  databaseId: string;
}

let cachedTarget: FirestoreDbTarget | null = null;
function getFirestoreTarget(): FirestoreDbTarget {
  if (cachedTarget) return cachedTarget;
  let projectId = process.env['FIREBASE_PROJECT_ID'] || '';
  let databaseId = process.env['FIREBASE_DATABASE_ID'] || '';
  try {
    const raw = fs.readFileSync(path.resolve('firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string; firestoreDatabaseId?: string };
    if (!projectId && typeof parsed.projectId === 'string') projectId = parsed.projectId;
    if (!databaseId && typeof parsed.firestoreDatabaseId === 'string') databaseId = parsed.firestoreDatabaseId;
  } catch {
    // rely on env
  }
  cachedTarget = {
    projectId,
    databaseId: databaseId || '(default)',
  };
  return cachedTarget;
}

interface FirestoreValue {
  stringValue?: string;
  booleanValue?: boolean;
  arrayValue?: { values?: FirestoreValue[] };
  timestampValue?: string;
}

interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreValue>;
  updateTime?: string;
}

function fromStringList(val: FirestoreValue | undefined): string[] {
  const arr = val?.arrayValue?.values;
  if (!Array.isArray(arr)) return [];
  return arr
    .map((item) => (typeof item.stringValue === 'string' ? item.stringValue : ''))
    .filter(Boolean);
}

function toStringList(items: string[]): FirestoreValue {
  return {
    arrayValue: {
      values: items.map((s) => ({ stringValue: s })),
    },
  };
}

function docName(target: FirestoreDbTarget, uid: string, providerId: string): string {
  return `projects/${target.projectId}/databases/${target.databaseId}/documents/users/${uid}/credentials/${providerId}`;
}

function docUrl(target: FirestoreDbTarget, uid: string, providerId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(target.projectId)}/databases/${encodeURIComponent(target.databaseId)}/documents/users/${encodeURIComponent(uid)}/credentials/${encodeURIComponent(providerId)}`;
}

function decodeCredentialDoc(doc: FirestoreDocument, fallbackUid: string, fallbackProviderId: string): DecryptedUserCredential | null {
  const f = doc.fields || {};
  const encStr = f['encryptedPayload']?.stringValue;
  if (!encStr) return null;

  let fields: VaultSecretFields = {};
  try {
    const blob = JSON.parse(encStr) as EncryptedBlob;
    const plain = decryptSecret(blob);
    fields = JSON.parse(plain) as VaultSecretFields;
  } catch {
    fields = {};
  }

  const nameParts = (doc.name || '').split('/');
  const providerId = f['providerId']?.stringValue || nameParts[nameParts.length - 1] || fallbackProviderId;

  return {
    ownerId: f['ownerId']?.stringValue || fallbackUid,
    providerId,
    fields,
    configuredFields: fromStringList(f['configuredFields']),
    oauthConnected: Boolean(f['oauthConnected']?.booleanValue),
    accountLabel: f['accountLabel']?.stringValue || '',
    scopes: fromStringList(f['scopes']),
    lastVerifiedAt: f['lastVerifiedAt']?.stringValue || '',
    updatedAt: f['updatedAt']?.timestampValue || doc.updateTime || undefined,
  };
}

function computeConfiguredFields(fields: VaultSecretFields): string[] {
  const out: string[] = [];
  if (fields.clientId?.trim()) out.push('clientId');
  if (fields.clientSecret?.trim()) out.push('clientSecret');
  if (fields.apiKey?.trim()) out.push('apiKey');
  if (fields.consumerKey?.trim()) out.push('consumerKey');
  if (fields.consumerSecret?.trim()) out.push('consumerSecret');
  if (fields.storeUrl?.trim()) out.push('storeUrl');
  if (fields.wpSiteUrl?.trim()) out.push('wpSiteUrl');
  if (fields.wpUsername?.trim()) out.push('wpUsername');
  if (fields.wpAppPassword?.trim()) out.push('wpAppPassword');
  if (fields.oauthAccessToken?.trim()) out.push('oauthAccessToken');
  if (fields.oauthRefreshToken?.trim()) out.push('oauthRefreshToken');
  return out.slice(0, 20);
}

function maskClientId(val: string | undefined): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (trimmed.length <= 10) return `${trimmed.slice(0, 3)}…`;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

// -----------------------------------------------------------------------------
// Firebase ID Token & Refresh Token Helpers (REST — zero private key required)
// -----------------------------------------------------------------------------
const globalVault = globalThis as typeof globalThis & {
  __agentOsFbTokenCache?: Map<string, { idToken: string; expiresAt: number }>;
};
const tokenCache = (globalVault.__agentOsFbTokenCache ??= new Map());

export async function verifyFirebaseIdToken(
  idToken: string,
): Promise<{ uid: string; email: string; idToken: string } | null> {
  const cfg = getAppConfig();
  if (!cfg.firebaseWebApiKey || !idToken) return null;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const u = json.users?.[0];
    if (!u?.localId || !u.email || !u.emailVerified) return null;
    return { uid: u.localId, email: u.email, idToken };
  } catch {
    return null;
  }
}

export async function verifyFirebaseBearerHeader(
  authHeader: string | undefined,
): Promise<{ uid: string; email: string; idToken: string } | null> {
  if (!authHeader) return null;
  const parts = authHeader.trim().split(' ');
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer' || !parts[1]) return null;
  return verifyFirebaseIdToken(parts[1]);
}

export async function getFreshIdTokenFromRefresh(
  uid: string,
  refreshToken: string,
): Promise<string | null> {
  const cached = tokenCache.get(uid);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.idToken;
  }
  const cfg = getAppConfig();
  if (!cfg.firebaseWebApiKey || !refreshToken) return null;
  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const resp = await fetch(
      `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cfg.firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!resp.ok) return null;
    const json = (await resp.json()) as { id_token?: string; expires_in?: string };
    if (!json.id_token) return null;
    const ttlSec = Math.max(60, Number(json.expires_in || 3600) - 300);
    tokenCache.set(uid, {
      idToken: json.id_token,
      expiresAt: Date.now() + ttlSec * 1000,
    });
    return json.id_token;
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Firestore REST CRUD on /users/{uid}/credentials/{providerId}
// -----------------------------------------------------------------------------
export function isValidProviderId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(id);
}

export async function getUserCredential(
  uid: string,
  providerId: string,
  firebaseIdToken: string,
): Promise<DecryptedUserCredential | null> {
  if (!isValidProviderId(providerId)) return null;
  const target = getFirestoreTarget();
  if (!target.projectId) return null;
  const resp = await fetch(docUrl(target, uid, providerId), {
    headers: { Authorization: `Bearer ${firebaseIdToken}` },
    signal: AbortSignal.timeout(8_000),
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`Firestore read failed (HTTP ${resp.status}).`);
  }
  const doc = (await resp.json()) as FirestoreDocument;
  return decodeCredentialDoc(doc, uid, providerId);
}

export async function listUserCredentialSummaries(
  uid: string,
  firebaseIdToken: string,
): Promise<UserCredentialSummary[]> {
  const target = getFirestoreTarget();
  if (!target.projectId) return [];
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(target.projectId)}/databases/${encodeURIComponent(target.databaseId)}/documents/users/${encodeURIComponent(uid)}/credentials?pageSize=50`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${firebaseIdToken}` },
    signal: AbortSignal.timeout(8_000),
  });
  if (resp.status === 404) return [];
  if (!resp.ok) {
    throw new Error(`Firestore list failed (HTTP ${resp.status}).`);
  }
  const json = (await resp.json()) as { documents?: FirestoreDocument[] };
  const results: UserCredentialSummary[] = [];
  for (const doc of json.documents || []) {
    const decoded = decodeCredentialDoc(doc, uid, '');
    if (!decoded) continue;
    results.push({
      providerId: decoded.providerId,
      configured: decoded.configuredFields.length > 0,
      configuredFields: decoded.configuredFields,
      oauthConnected: decoded.oauthConnected,
      accountLabel: decoded.accountLabel || null,
      scopes: decoded.scopes,
      lastVerifiedAt: decoded.lastVerifiedAt || null,
      storeUrl: decoded.fields.storeUrl || null,
      clientIdPreview: maskClientId(decoded.fields.clientId),
      updatedAt: decoded.updatedAt || null,
    });
  }
  return results;
}

export async function saveUserCredential(
  uid: string,
  providerId: string,
  firebaseIdToken: string,
  options: {
    fieldsPatch?: Partial<VaultSecretFields>;
    replaceOAuthTokens?: boolean;
    oauthConnected?: boolean;
    accountLabel?: string;
    scopes?: string[];
    lastVerifiedAt?: string;
  },
): Promise<UserCredentialSummary> {
  if (!isValidProviderId(providerId)) {
    throw new Error('Invalid providerId.');
  }
  const target = getFirestoreTarget();
  if (!target.projectId) {
    throw new Error('Firebase projectId is missing.');
  }

  const existing = await getUserCredential(uid, providerId, firebaseIdToken);
  const mergedFields: VaultSecretFields = { ...(existing?.fields || {}) };

  if (options.replaceOAuthTokens) {
    delete mergedFields.oauthAccessToken;
    delete mergedFields.oauthRefreshToken;
    delete mergedFields.metadata;
  }

  if (options.fieldsPatch) {
    for (const [k, v] of Object.entries(options.fieldsPatch)) {
      if (v === undefined) continue;
      if (k === 'metadata' && v && typeof v === 'object') {
        mergedFields.metadata = { ...(mergedFields.metadata || {}), ...(v as Record<string, string>) };
      } else if (typeof v === 'string' && v.trim().length > 0) {
        (mergedFields as Record<string, unknown>)[k] = v.trim();
      }
    }
  }

  const encryptedPayload = JSON.stringify(encryptSecret(JSON.stringify(mergedFields)));
  if (encryptedPayload.length > 7900) {
    throw new Error('Encrypted credential payload exceeds Firestore size limit.');
  }

  const configuredFields = computeConfiguredFields(mergedFields);
  const oauthConnected = options.oauthConnected ?? (existing?.oauthConnected ?? Boolean(mergedFields.oauthAccessToken));
  const accountLabel = (options.accountLabel ?? existing?.accountLabel ?? '').slice(0, 160);
  const scopes = (options.scopes ?? existing?.scopes ?? []).slice(0, 40);
  const lastVerifiedAt = (options.lastVerifiedAt ?? existing?.lastVerifiedAt ?? '').slice(0, 64);

  const fields: Record<string, FirestoreValue> = {
    ownerId: { stringValue: uid },
    providerId: { stringValue: providerId },
    encryptedPayload: { stringValue: encryptedPayload },
    configuredFields: toStringList(configuredFields),
    oauthConnected: { booleanValue: oauthConnected },
    accountLabel: { stringValue: accountLabel },
    scopes: toStringList(scopes),
    lastVerifiedAt: { stringValue: lastVerifiedAt },
  };

  const isCreate = !existing;
  const updateMask = isCreate
    ? ['ownerId', 'providerId', 'encryptedPayload', 'configuredFields', 'oauthConnected', 'accountLabel', 'scopes', 'lastVerifiedAt']
    : ['encryptedPayload', 'configuredFields', 'oauthConnected', 'accountLabel', 'scopes', 'lastVerifiedAt'];

  const updateTransforms = isCreate
    ? [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ]
    : [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }];

  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(target.projectId)}/databases/${encodeURIComponent(target.databaseId)}/documents:commit`;
  const resp = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${firebaseIdToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName(target, uid, providerId),
            fields,
          },
          updateMask: { fieldPaths: updateMask },
          updateTransforms,
        },
      ],
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Firestore save failed (HTTP ${resp.status}): ${errText.slice(0, 200)}`);
  }

  return {
    providerId,
    configured: configuredFields.length > 0,
    configuredFields,
    oauthConnected,
    accountLabel: accountLabel || null,
    scopes,
    lastVerifiedAt: lastVerifiedAt || null,
    storeUrl: mergedFields.storeUrl || null,
    clientIdPreview: maskClientId(mergedFields.clientId),
    updatedAt: new Date().toISOString(),
  };
}

export async function deleteUserCredential(
  uid: string,
  providerId: string,
  firebaseIdToken: string,
): Promise<boolean> {
  if (!isValidProviderId(providerId)) return false;
  const target = getFirestoreTarget();
  if (!target.projectId) return false;
  const resp = await fetch(docUrl(target, uid, providerId), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${firebaseIdToken}` },
    signal: AbortSignal.timeout(8_000),
  });
  return resp.ok || resp.status === 404;
}

export async function listUserWorkspacesViaRest(
  uid: string,
  firebaseIdToken: string,
): Promise<Array<{ id: string; name: string; mode: string }>> {
  const target = getFirestoreTarget();
  if (!target.projectId) return [];
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(target.projectId)}/databases/${encodeURIComponent(target.databaseId)}/documents:runQuery`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${firebaseIdToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'workspaces' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'ownerId' },
              op: 'EQUAL',
              value: { stringValue: uid },
            },
          },
          limit: 20,
        },
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!resp.ok) return [];
    const rows = (await resp.json()) as Array<{ document?: FirestoreDocument }>;
    return rows
      .filter((r) => Boolean(r.document?.name))
      .map((r) => {
        const parts = (r.document!.name || '').split('/');
        const f = r.document!.fields || {};
        return {
          id: parts[parts.length - 1] || '',
          name: f['name']?.stringValue || 'Workspace',
          mode: f['mode']?.stringValue || 'live',
        };
      });
  } catch {
    return [];
  }
}

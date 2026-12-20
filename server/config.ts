import fs from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  host: string;
  appBaseUrl: string;
  oauthIssuer: string;
  mcpResourceUri: string;
  mode: 'demo' | 'live';
  allowedOrigins: string[];
  allowedOwnerEmails: string[];
  firebaseWebApiKey: string;
  firebaseProjectId: string;
  mcpProtocolVersion: string;
  encryptionKeyConfigured: boolean;
  firebaseAdminConfigured: boolean;
  geminiConfigured: boolean;
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

let cachedFirebaseConfig: { apiKey?: string; projectId?: string } | null = null;
function loadPublicFirebaseConfig(): { apiKey?: string; projectId?: string } {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  try {
    const raw = fs.readFileSync(path.resolve('firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { apiKey?: string; projectId?: string };
    cachedFirebaseConfig = {
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : undefined,
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId : undefined,
    };
  } catch {
    cachedFirebaseConfig = {};
  }
  return cachedFirebaseConfig;
}

export function getAppConfig(): AppConfig {
  const nodeEnv = process.env['NODE_ENV'] || 'development';
  const port = Number(process.env['PORT'] || 3000);
  const rawBase =
    process.env['APP_BASE_URL'] ||
    process.env['APP_URL'] ||
    process.env['RENDER_EXTERNAL_URL'] ||
    `http://localhost:${port}`;
  const appBaseUrl = stripTrailingSlash(rawBase);
  const oauthIssuer = stripTrailingSlash(
    process.env['AGENTOS_OAUTH_ISSUER'] || appBaseUrl,
  );
  const mcpResourceUri = stripTrailingSlash(
    process.env['AGENTOS_MCP_RESOURCE_URI'] || `${appBaseUrl}/mcp`,
  );
  const envMode = process.env['AGENTOS_MODE']?.toLowerCase();
  const mode: 'demo' | 'live' = envMode === 'demo' ? 'demo' : 'live';

  const rawAllowed = process.env['ALLOWED_ORIGINS'] || '';
  const parsedOrigins = rawAllowed
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
    .map((o) => {
      try {
        return new URL(o).origin;
      } catch {
        return '';
      }
    })
    .filter(Boolean);

  for (const candidate of [appBaseUrl, process.env['APP_URL'], process.env['RENDER_EXTERNAL_URL']]) {
    if (!candidate) continue;
    try {
      const origin = new URL(stripTrailingSlash(candidate)).origin;
      if (!parsedOrigins.includes(origin)) parsedOrigins.push(origin);
    } catch {
      // Ignore invalid URL
    }
  }

  const fbPublic = loadPublicFirebaseConfig();
  const allowedOwnerEmails = (process.env['ALLOWED_OWNER_EMAILS'] || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  return {
    nodeEnv,
    port,
    host: '0.0.0.0',
    appBaseUrl,
    oauthIssuer,
    mcpResourceUri,
    mode,
    allowedOrigins: parsedOrigins,
    allowedOwnerEmails,
    firebaseWebApiKey: process.env['FIREBASE_WEB_API_KEY'] || fbPublic.apiKey || '',
    firebaseProjectId: process.env['FIREBASE_PROJECT_ID'] || fbPublic.projectId || '',
    mcpProtocolVersion: '2025-03-26',
    encryptionKeyConfigured: Boolean(process.env['OAUTH_ENCRYPTION_KEY']),
    firebaseAdminConfigured: Boolean(
      process.env['FIREBASE_PROJECT_ID'] &&
        process.env['FIREBASE_CLIENT_EMAIL'] &&
        process.env['FIREBASE_PRIVATE_KEY'],
    ),
    geminiConfigured: Boolean(
      process.env['GEMINI_API_KEY'] &&
        process.env['GEMINI_API_KEY'] !== 'MY_GEMINI_API_KEY',
    ),
  };
}

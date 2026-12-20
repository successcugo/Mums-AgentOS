export interface AppConfig {
  nodeEnv: string;
  port: number;
  host: string;
  appBaseUrl: string;
  oauthIssuer: string;
  mcpResourceUri: string;
  mode: 'demo' | 'live';
  allowedOrigins: string[];
  mcpProtocolVersion: string;
  encryptionKeyConfigured: boolean;
  firebaseAdminConfigured: boolean;
  geminiConfigured: boolean;
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function getAppConfig(): AppConfig {
  const nodeEnv = process.env['NODE_ENV'] || 'development';
  const port = Number(process.env['PORT'] || 3000);
  const rawBase =
    process.env['APP_BASE_URL'] ||
    process.env['APP_URL'] ||
    `http://localhost:${port}`;
  const appBaseUrl = stripTrailingSlash(rawBase);
  const oauthIssuer = stripTrailingSlash(
    process.env['AGENTOS_OAUTH_ISSUER'] || appBaseUrl,
  );
  const mcpResourceUri = stripTrailingSlash(
    process.env['AGENTOS_MCP_RESOURCE_URI'] || `${appBaseUrl}/mcp`,
  );
  const envMode = process.env['AGENTOS_MODE']?.toLowerCase();
  const mode: 'demo' | 'live' = envMode === 'live' ? 'live' : 'demo';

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

  try {
    const baseOrigin = new URL(appBaseUrl).origin;
    if (!parsedOrigins.includes(baseOrigin)) {
      parsedOrigins.push(baseOrigin);
    }
  } catch {
    // Ignore malformed base URL
  }

  return {
    nodeEnv,
    port,
    host: '0.0.0.0',
    appBaseUrl,
    oauthIssuer,
    mcpResourceUri,
    mode,
    allowedOrigins: parsedOrigins,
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

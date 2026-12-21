export type ConnectorAuthMethod =
  | 'oauth2_pkce'
  | 'oauth2'
  | 'api_key'
  | 'app_password'
  | 'service_account'
  | 'mcp_only'
  | 'unavailable';

export interface ProviderCatalogEntry {
  providerId: string;
  providerName: string;
  category: 'Workspace' | 'Media' | 'Publishing' | 'Email' | 'Commerce' | 'Payments' | 'Developer' | 'Knowledge' | 'Communication';
  authMethod: ConnectorAuthMethod;
  authLabel: string;
  supportsDirectOAuth: boolean;
  envKeys: string[];
  requiredScopes: string[];
  callbackPath: string | null;
  capabilities: string[];
  setupSummary: string;
  billingNote: string;
  officialDocsUrl: string;
}

export const PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  {
    providerId: 'google_workspace',
    providerName: 'Google Workspace',
    category: 'Workspace',
    authMethod: 'oauth2_pkce',
    authLabel: 'OAuth 2.0 + PKCE',
    supportsDirectOAuth: true,
    envKeys: ['GOOGLE_WORKSPACE_CLIENT_ID', 'GOOGLE_WORKSPACE_CLIENT_SECRET'],
    requiredScopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/documents.readonly',
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/gmail.readonly',
    ],
    callbackPath: '/api/integrations/oauth/google_workspace/callback',
    capabilities: ['Read Docs & Sheets metadata', 'Sync calendar milestones', 'Link external Drive assets'],
    setupSummary: 'Create an OAuth 2.0 Web Client in Google Cloud Console and register the exact callback URL.',
    billingNote: 'Free tier API quotas available; separate from Firebase Auth sign-in.',
    officialDocsUrl: 'https://console.cloud.google.com/apis/credentials',
  },
  {
    providerId: 'youtube',
    providerName: 'YouTube Data & Analytics',
    category: 'Media',
    authMethod: 'oauth2_pkce',
    authLabel: 'OAuth 2.0 + PKCE',
    supportsDirectOAuth: true,
    envKeys: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
    requiredScopes: [
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/yt-analytics.readonly',
      'https://www.googleapis.com/auth/youtube.upload',
    ],
    callbackPath: '/api/integrations/oauth/youtube/callback',
    capabilities: ['List channel videos', 'Fetch analytics reports', 'Prepare approval-gated uploads'],
    setupSummary: 'Enable YouTube Data API v3 and Analytics API; video uploads always require Level 3 approval.',
    billingNote: 'Free daily API quota units; verify upload quota for production channels.',
    officialDocsUrl: 'https://developers.google.com/youtube/v3',
  },
  {
    providerId: 'wordpress',
    providerName: 'WordPress',
    category: 'Publishing',
    authMethod: 'oauth2',
    authLabel: 'OAuth 2.0 (WP.com) / App Password (Self-Hosted)',
    supportsDirectOAuth: true,
    envKeys: ['WORDPRESS_CLIENT_ID', 'WORDPRESS_CLIENT_SECRET'],
    requiredScopes: ['posts:read', 'posts:draft', 'media:read'],
    callbackPath: '/api/integrations/oauth/wordpress/callback',
    capabilities: ['List published & draft posts', 'Create & update drafts', 'Submit publish approval requests'],
    setupSummary: 'Use WordPress.com OAuth 2.0 for hosted sites, or configure an Application Password for self-hosted WP REST API.',
    billingNote: 'No extra API fee on self-hosted WordPress.',
    officialDocsUrl: 'https://developer.wordpress.org/rest-api/',
  },
  {
    providerId: 'woocommerce',
    providerName: 'WooCommerce',
    category: 'Commerce',
    authMethod: 'api_key',
    authLabel: 'REST API Key (Non-OAuth)',
    supportsDirectOAuth: false,
    envKeys: ['WOOCOMMERCE_STORE_URL', 'WOOCOMMERCE_CONSUMER_KEY', 'WOOCOMMERCE_CONSUMER_SECRET'],
    requiredScopes: ['read', 'write_drafts'],
    callbackPath: null,
    capabilities: ['List products & inventory', 'Retrieve order summaries', 'Draft catalogue updates'],
    setupSummary: 'WooCommerce REST API uses Consumer Key/Secret (not user OAuth). Store strictly in Render environment variables.',
    billingNote: 'Included with self-hosted WooCommerce; live price changes require Level 3 approval.',
    officialDocsUrl: 'https://woocommerce.github.io/woocommerce-rest-api-docs/',
  },
  {
    providerId: 'brevo',
    providerName: 'Brevo Email',
    category: 'Email',
    authMethod: 'api_key',
    authLabel: 'API Key (Non-OAuth)',
    supportsDirectOAuth: false,
    envKeys: ['BREVO_API_KEY'],
    requiredScopes: ['contacts:read', 'campaigns:draft'],
    callbackPath: null,
    capabilities: ['Search authorised contacts', 'Draft email campaigns', 'Read campaign performance'],
    setupSummary: 'Brevo authenticates server-to-server via an API v3 key. Sending campaigns requires Level 3 human approval.',
    billingNote: 'Free plan available with daily email send caps.',
    officialDocsUrl: 'https://developers.brevo.com/',
  },
  {
    providerId: 'paystack',
    providerName: 'Paystack Payments',
    category: 'Payments',
    authMethod: 'api_key',
    authLabel: 'Secret Key (Non-OAuth)',
    supportsDirectOAuth: false,
    envKeys: ['PAYSTACK_SECRET_KEY'],
    requiredScopes: ['transactions:verify', 'refunds:request'],
    callbackPath: null,
    capabilities: ['Verify payment transactions', 'Inspect settlement status', 'Submit Level 3 refund requests'],
    setupSummary: 'Paystack uses server-side secret keys only. Never expose keys in browser code or agent context.',
    billingNote: 'Transaction fees apply in live mode; Demo mode blocks real payment calls.',
    officialDocsUrl: 'https://paystack.com/docs/api/',
  },
  {
    providerId: 'github',
    providerName: 'GitHub',
    category: 'Developer',
    authMethod: 'oauth2_pkce',
    authLabel: 'OAuth 2.0',
    supportsDirectOAuth: true,
    envKeys: ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
    requiredScopes: ['read:user', 'repo'],
    callbackPath: '/api/integrations/oauth/github/callback',
    capabilities: ['Sync AgentOS source repo', 'Trigger Render GitHub deploys', 'Inspect workflow runs'],
    setupSummary: 'Register a GitHub OAuth App with the exact callback URL for source-control and automation workflows.',
    billingNote: 'Free for standard repositories and public/private deployments.',
    officialDocsUrl: 'https://github.com/settings/developers',
  },
  {
    providerId: 'notion',
    providerName: 'Notion',
    category: 'Knowledge',
    authMethod: 'oauth2',
    authLabel: 'OAuth 2.0',
    supportsDirectOAuth: true,
    envKeys: ['NOTION_CLIENT_ID', 'NOTION_CLIENT_SECRET'],
    requiredScopes: ['content:read', 'content:insert'],
    callbackPath: '/api/integrations/oauth/notion/callback',
    capabilities: ['Sync brand constitutions', 'Search workspace knowledge pages', 'Link reference docs'],
    setupSummary: 'Create a public Notion integration and register the exact redirect URI.',
    billingNote: 'Free API access subject to Notion workspace rate limits.',
    officialDocsUrl: 'https://www.notion.so/my-integrations',
  },
  {
    providerId: 'slack',
    providerName: 'Slack',
    category: 'Communication',
    authMethod: 'oauth2',
    authLabel: 'OAuth 2.0',
    supportsDirectOAuth: true,
    envKeys: ['SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET'],
    requiredScopes: ['chat:write', 'channels:read'],
    callbackPath: '/api/integrations/oauth/slack/callback',
    capabilities: ['Send approval notifications', 'Deliver completed task summaries', 'Escalate failed jobs'],
    setupSummary: 'Create a Slack App with bot scopes and exact callback URL.',
    billingNote: 'Free tier Slack workspaces supported.',
    officialDocsUrl: 'https://api.slack.com/apps',
  },
];

export function isProviderEnvConfigured(entry: ProviderCatalogEntry): boolean {
  return entry.envKeys.every((key) => {
    const val = process.env[key];
    return Boolean(val && val.trim().length > 0 && !val.startsWith('MY_'));
  });
}

export function getProviderCatalogWithRuntimeStatus() {
  return PROVIDER_CATALOG.map((entry) => ({
    ...entry,
    envConfigured: isProviderEnvConfigured(entry),
    runtimeStatus: isProviderEnvConfigured(entry) ? 'awaiting_auth' : 'not_configured',
  }));
}

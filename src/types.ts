export type NavSection =
  | 'command_centre'
  | 'projects'
  | 'agents'
  | 'mcp_connections'
  | 'mcp_server'
  | 'integrations'
  | 'workflows'
  | 'tasks'
  | 'approvals'
  | 'knowledge'
  | 'calendar'
  | 'assets'
  | 'analytics'
  | 'audit'
  | 'settings';

export type ConnectionStatus =
  | 'not_configured'
  | 'demo'
  | 'awaiting_auth'
  | 'connected'
  | 'error'
  | 'reauth_required'
  | 'revoked';

export const CONNECTION_STATUS_LABELS: Record<ConnectionStatus, string> = {
  not_configured: 'Not configured',
  demo: 'Demo',
  awaiting_auth: 'Awaiting authorisation',
  connected: 'Connected',
  error: 'Connection error',
  reauth_required: 'Reauthorisation required',
  revoked: 'Revoked',
};

export interface WorkspaceDoc {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  mode: 'demo' | 'live';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProjectDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  name: string;
  category: 'editorial' | 'media' | 'commerce' | 'research' | 'finance' | 'operations';
  summary?: string;
  activeSpecVersion: number;
  status: 'active' | 'paused' | 'archived';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProjectSpecDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  projectId: string;
  version: number;
  title: string;
  audience?: string;
  brandRules?: string;
  contentInstructions?: string;
  prohibitedClaims?: string;
  approvalRequirements?: string;
  outputTemplate?: string;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AgentDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  name: string;
  provider: string;
  protocol: 'mcp' | 'a2a' | 'internal';
  role?: string;
  status: 'active' | 'paused' | 'revoked';
  projectIds?: string[];
  scopes?: string[];
  maxRiskLevel: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface McpDiscoveredTool {
  name: string;
  description: string;
  riskLevel: number;
}

export interface McpServerDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  name: string;
  provider?: string;
  endpointUrl: string;
  authType: 'oauth2_pkce' | 'bearer_token' | 'api_key' | 'none_demo';
  status: ConnectionStatus;
  discoveredTools?: McpDiscoveredTool[];
  enabledTools?: string[];
  grantedScopes?: string[];
  lastTestedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConnectorDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  providerId: string;
  providerName: string;
  authMethod: 'oauth2_pkce' | 'oauth2' | 'api_key' | 'app_password' | 'service_account' | 'mcp_only' | 'unavailable';
  status: ConnectionStatus;
  accountLabel?: string;
  scopes?: string[];
  projectIds?: string[];
  lastVerifiedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OAuthGrantDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  clientId: string;
  clientName: string;
  provider?: string;
  projectIds?: string[];
  scopes?: string[];
  mode: 'demo' | 'live';
  status: 'active' | 'revoked' | 'expired';
  expiresAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkflowDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  projectId: string;
  name: string;
  triggerType: 'manual' | 'external_scheduler' | 'callback' | 'approval_event';
  assignedAgentId?: string;
  steps?: string[];
  requiresApproval?: boolean;
  status: 'active' | 'paused' | 'draft';
  runCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TaskDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  projectId: string;
  title: string;
  objective?: string;
  specVersion?: number;
  assignedAgentId?: string;
  allowedTools?: string[];
  riskLevel: number;
  status: 'queued' | 'in_progress' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
  idempotencyKey?: string;
  deliverableSummary?: string;
  deliverableUrl?: string;
  deadline?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ApprovalDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  projectId: string;
  toolName: string;
  summary: string;
  requestedByAgent: string;
  riskLevel: number;
  payloadPreview?: string;
  payloadHash: string;
  mode: 'demo' | 'live';
  status: 'pending' | 'approved' | 'rejected' | 'executed';
  decisionNote?: string;
  decidedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KnowledgeDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  projectId: string;
  title: string;
  kind: 'reference' | 'policy' | 'template' | 'research';
  summary?: string;
  sourceUrl?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CalendarDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  projectId: string;
  title: string;
  channel: 'wordpress' | 'youtube' | 'email' | 'commerce' | 'social';
  scheduledDate: string;
  status: 'idea' | 'draft' | 'in_review' | 'approved' | 'published_demo';
  ownerAgent?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AssetDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  projectId: string;
  name: string;
  assetType: 'document' | 'image' | 'video' | 'audio' | 'dataset' | 'link';
  externalUrl?: string;
  provider?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  projectId?: string;
  actor: string;
  action: string;
  domain: string;
  riskLevel: number;
  outcome: 'allowed' | 'blocked' | 'approval_required' | 'demo_executed' | 'error';
  details?: string;
  createdAt?: unknown;
}

export interface ProviderCatalogEntry {
  providerId: string;
  providerName: string;
  category: string;
  authMethod: ConnectorDoc['authMethod'];
  authLabel: string;
  supportsDirectOAuth: boolean;
  envKeys: string[];
  requiredScopes: string[];
  callbackPath: string | null;
  capabilities: string[];
  setupSummary: string;
  billingNote: string;
  officialDocsUrl: string;
  envConfigured: boolean;
  serverConnected?: boolean;
  accountLabel?: string | null;
  lastVerifiedAt?: string | null;
  runtimeStatus: ConnectionStatus;
}

export interface ToolRegistryEntry {
  name: string;
  domain: string;
  description: string;
  requiredScopes: string[];
  riskLevel: 1 | 2 | 3 | 4;
  approvalPolicy: string;
  connectorDependency: string | null;
  timeoutMs: number;
  idempotent: boolean;
  version: string;
  implementationStatus: 'demo' | 'live' | 'planned';
  inputSchema: Record<string, unknown>;
}

export interface RuntimeInfo {
  mode: 'demo' | 'live';
  appBaseUrl: string;
  oauthIssuer: string;
  mcpResourceUri: string;
  mcpProtocolVersion: string;
  encryptionKeyConfigured: boolean;
  firebaseAdminConfigured: boolean;
  geminiConfigured: boolean;
  hostingTarget: string;
  uptimeMonitorEndpoint: string;
  storageNote: string;
}

export interface WorkspaceConfigDoc {
  id: string;
  ownerId: string;
  workspaceId: string;
  appBaseUrl?: string;
  allowedOrigins?: string;
  agentosMode: 'demo' | 'live';
  oauthIssuer?: string;
  mcpResourceUri?: string;
  firebaseProjectId?: string;
  woocommerceStoreUrl?: string;
  uptimeMonitorUrl?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EnvStatusEntry {
  key: string;
  group: string;
  secret: boolean;
  configured: boolean;
  note: string;
}

export interface EnterpriseSnapshot {
  workspaces: WorkspaceDoc[];
  projects: ProjectDoc[];
  projectSpecs: ProjectSpecDoc[];
  agents: AgentDoc[];
  mcpServers: McpServerDoc[];
  connectors: ConnectorDoc[];
  oauthGrants: OAuthGrantDoc[];
  workflows: WorkflowDoc[];
  tasks: TaskDoc[];
  approvals: ApprovalDoc[];
  knowledgeItems: KnowledgeDoc[];
  calendarItems: CalendarDoc[];
  assets: AssetDoc[];
  auditEvents: AuditDoc[];
  workspaceConfigs: WorkspaceConfigDoc[];
}

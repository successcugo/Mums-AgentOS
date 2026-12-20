export type RiskLevel = 1 | 2 | 3 | 4;

export interface AgentOsToolDefinition {
  name: string;
  domain: string;
  description: string;
  requiredScopes: string[];
  riskLevel: RiskLevel;
  approvalPolicy: 'autonomous' | 'controlled' | 'human_approval_required' | 'admin_only';
  connectorDependency: string | null;
  timeoutMs: number;
  idempotent: boolean;
  version: string;
  implementationStatus: 'demo' | 'live' | 'planned';
  inputSchema: {
    type: 'object';
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required?: string[];
  };
  outputSchema: {
    type: 'object';
    properties: Record<string, { type: string; description: string }>;
  };
}

export const ALL_OAUTH_SCOPES: string[] = [
  'context:read',
  'projects:read',
  'specs:read',
  'knowledge:read',
  'tasks:read',
  'tasks:write',
  'workflows:read',
  'workflows:run',
  'research:read',
  'research:write',
  'content:read',
  'content:write',
  'content:review',
  'calendar:read',
  'calendar:write',
  'wordpress:read',
  'wordpress:draft',
  'wordpress:publish:request',
  'youtube:read',
  'youtube:analytics',
  'youtube:upload:request',
  'email:read',
  'email:draft',
  'email:send:request',
  'commerce:read',
  'commerce:draft',
  'commerce:change:request',
  'payments:read',
  'payments:refund:request',
  'analytics:read',
  'assets:read',
  'assets:write',
];

function tool(
  name: string,
  domain: string,
  description: string,
  requiredScopes: string[],
  riskLevel: RiskLevel,
  connectorDependency: string | null,
  idempotent: boolean,
  properties: AgentOsToolDefinition['inputSchema']['properties'],
  required: string[] = [],
  implementationStatus: 'demo' | 'live' | 'planned' = 'demo',
): AgentOsToolDefinition {
  const approvalPolicy =
    riskLevel === 1
      ? 'autonomous'
      : riskLevel === 2
        ? 'controlled'
        : riskLevel === 3
          ? 'human_approval_required'
          : 'admin_only';
  return {
    name,
    domain,
    description,
    requiredScopes,
    riskLevel,
    approvalPolicy,
    connectorDependency,
    timeoutMs: riskLevel >= 3 ? 15000 : 8000,
    idempotent,
    version: '1.0.0',
    implementationStatus,
    inputSchema: { type: 'object', properties, required },
    outputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Execution status or approval state' },
        mode: { type: 'string', description: 'demo or live execution mode' },
        data: { type: 'object', description: 'Structured tool output payload' },
      },
    },
  };
}

export const AGENTOS_TOOLS: AgentOsToolDefinition[] = [
  // A. Enterprise context
  tool('agentos.context.get', 'Enterprise Context', 'Return active enterprise context scoped strictly to the authorized workspace and project.', ['context:read'], 1, null, true, { projectId: { type: 'string', description: 'Target project ID' } }, [], 'live'),
  tool('agentos.workspaces.list', 'Enterprise Context', 'List authorized workspaces for the current agent client.', ['context:read'], 1, null, true, {}, [], 'live'),
  tool('agentos.projects.list', 'Enterprise Context', 'List businesses and projects accessible under the granted scopes.', ['projects:read'], 1, null, true, { workspaceId: { type: 'string', description: 'Optional workspace ID' } }),
  tool('agentos.projects.get', 'Enterprise Context', 'Get metadata for a single authorized project.', ['projects:read'], 1, null, true, { projectId: { type: 'string', description: 'Project ID' } }, ['projectId']),
  tool('agentos.specs.get_active', 'Enterprise Context', 'Load the active versioned operating constitution for a single project (isolated from other brands).', ['specs:read'], 1, null, true, { projectId: { type: 'string', description: 'Project ID' } }, ['projectId']),
  tool('agentos.knowledge.search', 'Enterprise Context', 'Search project-isolated Knowledge Vault records.', ['knowledge:read'], 1, null, true, { projectId: { type: 'string', description: 'Project ID' }, query: { type: 'string', description: 'Search phrase' } }, ['projectId', 'query']),

  // B. Task and workflow management
  tool('agentos.tasks.create', 'Tasks & Workflows', 'Create a durable delegation task record with idempotency key.', ['tasks:write'], 2, null, true, { projectId: { type: 'string', description: 'Project ID' }, title: { type: 'string', description: 'Task title' }, objective: { type: 'string', description: 'Structured objective' }, idempotencyKey: { type: 'string', description: 'Unique retry-safe key' } }, ['projectId', 'title']),
  tool('agentos.tasks.get', 'Tasks & Workflows', 'Fetch status and deliverable reference for a delegated task.', ['tasks:read'], 1, null, true, { taskId: { type: 'string', description: 'Task ID' } }, ['taskId']),
  tool('agentos.tasks.update', 'Tasks & Workflows', 'Update task progress metadata within authorized project scope.', ['tasks:write'], 2, null, true, { taskId: { type: 'string', description: 'Task ID' }, status: { type: 'string', description: 'Next state', enum: ['queued', 'in_progress', 'awaiting_approval', 'failed'] } }, ['taskId', 'status']),
  tool('agentos.tasks.submit_result', 'Tasks & Workflows', 'Submit completion summary, deliverable URL, and evidence for a delegated task.', ['tasks:write'], 2, null, true, { taskId: { type: 'string', description: 'Task ID' }, summary: { type: 'string', description: 'Completion summary' }, deliverableUrl: { type: 'string', description: 'External URL to deliverable' } }, ['taskId', 'summary']),
  tool('agentos.workflows.list', 'Tasks & Workflows', 'List registered automation workflows for a project.', ['workflows:read'], 1, null, true, { projectId: { type: 'string', description: 'Optional project ID' } }),
  tool('agentos.workflows.get', 'Tasks & Workflows', 'Inspect workflow steps and approval requirements.', ['workflows:read'], 1, null, true, { workflowId: { type: 'string', description: 'Workflow ID' } }, ['workflowId']),
  tool('agentos.workflows.start', 'Tasks & Workflows', 'Start an asynchronous durable workflow execution.', ['workflows:run'], 2, null, false, { workflowId: { type: 'string', description: 'Workflow ID' }, idempotencyKey: { type: 'string', description: 'Retry-safe execution key' } }, ['workflowId']),

  // C. Research and knowledge
  tool('agentos.research.search', 'Research & Assets', 'Search saved research briefs inside the authorized project.', ['research:read'], 1, null, true, { projectId: { type: 'string', description: 'Project ID' }, query: { type: 'string', description: 'Search query' } }, ['projectId', 'query']),
  tool('agentos.research.save', 'Research & Assets', 'Persist a structured research note with source citations.', ['research:write'], 2, null, false, { projectId: { type: 'string', description: 'Project ID' }, title: { type: 'string', description: 'Brief title' }, summary: { type: 'string', description: 'Findings summary' }, sourceUrl: { type: 'string', description: 'Primary source URL' } }, ['projectId', 'title', 'summary']),
  tool('agentos.research.get', 'Research & Assets', 'Retrieve a specific research document by ID.', ['research:read'], 1, null, true, { researchId: { type: 'string', description: 'Research ID' } }, ['researchId']),
  tool('agentos.assets.search', 'Research & Assets', 'Search external asset URL metadata inside the project.', ['assets:read'], 1, null, true, { projectId: { type: 'string', description: 'Project ID' }, query: { type: 'string', description: 'Filter phrase' } }, ['projectId']),
  tool('agentos.assets.create', 'Research & Assets', 'Register an external asset URL and metadata record without storing binaries on Render.', ['assets:write'], 2, null, false, { projectId: { type: 'string', description: 'Project ID' }, name: { type: 'string', description: 'Asset label' }, externalUrl: { type: 'string', description: 'External HTTPS URL' } }, ['projectId', 'name', 'externalUrl']),

  // D. Content production
  tool('agentos.content.create_draft', 'Content Production', 'Create a brand-compliant content draft adhering to the active project constitution.', ['content:write'], 2, null, false, { projectId: { type: 'string', description: 'Project ID' }, title: { type: 'string', description: 'Draft headline' }, body: { type: 'string', description: 'Draft content body' } }, ['projectId', 'title']),
  tool('agentos.content.update_draft', 'Content Production', 'Update an existing content draft before review.', ['content:write'], 2, null, true, { draftId: { type: 'string', description: 'Draft ID' }, body: { type: 'string', description: 'Updated content body' } }, ['draftId']),
  tool('agentos.content.get', 'Content Production', 'Retrieve a content draft by ID.', ['content:read'], 1, null, true, { draftId: { type: 'string', description: 'Draft ID' } }, ['draftId']),
  tool('agentos.content.validate', 'Content Production', 'Validate a draft against prohibited claims and project constitution rules.', ['content:read', 'specs:read'], 1, null, true, { projectId: { type: 'string', description: 'Project ID' }, text: { type: 'string', description: 'Content to check' } }, ['projectId', 'text']),
  tool('agentos.content.submit_for_review', 'Content Production', 'Submit a draft for human editorial review.', ['content:review'], 2, null, true, { draftId: { type: 'string', description: 'Draft ID' }, note: { type: 'string', description: 'Reviewer note' } }, ['draftId']),

  // E. Website and publishing (WordPress)
  tool('agentos.wordpress.list_posts', 'WordPress', 'List posts and drafts from the authorised WordPress site.', ['wordpress:read'], 1, 'wordpress', true, { projectId: { type: 'string', description: 'Project ID' }, status: { type: 'string', description: 'Post filter status' } }, ['projectId'], 'live'),
  tool('agentos.wordpress.get_post', 'WordPress', 'Retrieve a WordPress post or draft record.', ['wordpress:read'], 1, 'wordpress', true, { projectId: { type: 'string', description: 'Project ID' }, postId: { type: 'string', description: 'WordPress post ID' } }, ['projectId', 'postId'], 'live'),
  tool('agentos.wordpress.create_draft', 'WordPress', 'Create a WordPress draft post (does not publish publicly).', ['wordpress:draft'], 2, 'wordpress', false, { projectId: { type: 'string', description: 'Project ID' }, title: { type: 'string', description: 'Post title' }, content: { type: 'string', description: 'HTML/Markdown draft' } }, ['projectId', 'title'], 'live'),
  tool('agentos.wordpress.update_draft', 'WordPress', 'Modify an existing WordPress draft post.', ['wordpress:draft'], 2, 'wordpress', true, { projectId: { type: 'string', description: 'Project ID' }, postId: { type: 'string', description: 'Post ID' }, title: { type: 'string', description: 'Updated title' } }, ['projectId', 'postId'], 'live'),
  tool('agentos.wordpress.request_publish', 'WordPress', 'Request Level 3 human approval to publish a live WordPress post.', ['wordpress:publish:request'], 3, 'wordpress', false, { projectId: { type: 'string', description: 'Project ID' }, postId: { type: 'string', description: 'Draft post ID' }, title: { type: 'string', description: 'Exact title bound to approval hash' } }, ['projectId', 'postId', 'title'], 'live'),

  // F. YouTube operations
  tool('agentos.youtube.list_videos', 'YouTube', 'List videos on the authorised YouTube channel.', ['youtube:read'], 1, 'youtube', true, { projectId: { type: 'string', description: 'Project ID' } }, ['projectId'], 'live'),
  tool('agentos.youtube.analytics.get', 'YouTube', 'Retrieve channel views, watch time, and retention summary.', ['youtube:analytics'], 1, 'youtube', true, { projectId: { type: 'string', description: 'Project ID' }, period: { type: 'string', description: 'Time window e.g. 28d' } }, ['projectId'], 'live'),
  tool('agentos.youtube.prepare_upload', 'YouTube', 'Validate metadata, thumbnail URL, and constitution compliance before upload.', ['youtube:read'], 2, 'youtube', true, { projectId: { type: 'string', description: 'Project ID' }, title: { type: 'string', description: 'Video title' }, description: { type: 'string', description: 'Video description' } }, ['projectId', 'title'], 'live'),
  tool('agentos.youtube.request_upload', 'YouTube', 'Request Level 3 human approval to upload a video to YouTube.', ['youtube:upload:request'], 3, 'youtube', false, { projectId: { type: 'string', description: 'Project ID' }, title: { type: 'string', description: 'Exact video title' }, assetUrl: { type: 'string', description: 'External video source URL' } }, ['projectId', 'title', 'assetUrl'], 'live'),

  // G. Email and audience management
  tool('agentos.email.contacts.search', 'Email & Audience', 'Search authorised audience contacts (PII minimized).', ['email:read'], 1, 'brevo', true, { projectId: { type: 'string', description: 'Project ID' }, segment: { type: 'string', description: 'Segment name' } }, ['projectId'], 'live'),
  tool('agentos.email.campaign.create_draft', 'Email & Audience', 'Create a draft email campaign in Brevo.', ['email:draft'], 2, 'brevo', false, { projectId: { type: 'string', description: 'Project ID' }, subject: { type: 'string', description: 'Email subject line' }, segment: { type: 'string', description: 'Target segment' } }, ['projectId', 'subject'], 'live'),
  tool('agentos.email.campaign.update_draft', 'Email & Audience', 'Update an existing draft email campaign.', ['email:draft'], 2, 'brevo', true, { projectId: { type: 'string', description: 'Project ID' }, campaignId: { type: 'string', description: 'Campaign ID' }, subject: { type: 'string', description: 'Updated subject' } }, ['projectId', 'campaignId'], 'planned'),
  tool('agentos.email.campaign.request_send', 'Email & Audience', 'Request Level 3 human approval to send a marketing campaign.', ['email:send:request'], 3, 'brevo', false, { projectId: { type: 'string', description: 'Project ID' }, campaignId: { type: 'string', description: 'Campaign ID' }, recipientCount: { type: 'string', description: 'Estimated recipients' } }, ['projectId', 'campaignId'], 'live'),
  tool('agentos.email.performance.get', 'Email & Audience', 'Fetch open, click, and unsubscribe metrics for a campaign.', ['email:read'], 1, 'brevo', true, { projectId: { type: 'string', description: 'Project ID' }, campaignId: { type: 'string', description: 'Optional campaign ID' } }, ['projectId'], 'live'),

  // H. Commerce and payments
  tool('agentos.commerce.products.list', 'Commerce & Payments', 'List products from the authorised WooCommerce store.', ['commerce:read'], 1, 'woocommerce', true, { projectId: { type: 'string', description: 'Project ID' } }, ['projectId'], 'live'),
  tool('agentos.commerce.products.get', 'Commerce & Payments', 'Retrieve a single product record and SKU metadata.', ['commerce:read'], 1, 'woocommerce', true, { projectId: { type: 'string', description: 'Project ID' }, productId: { type: 'string', description: 'Product ID' } }, ['projectId', 'productId'], 'live'),
  tool('agentos.commerce.orders.get_summary', 'Commerce & Payments', 'Return aggregated order summary without unnecessary customer PII.', ['commerce:read'], 1, 'woocommerce', true, { projectId: { type: 'string', description: 'Project ID' }, period: { type: 'string', description: 'Reporting period' } }, ['projectId'], 'live'),
  tool('agentos.commerce.inventory.get', 'Commerce & Payments', 'Inspect current inventory counts and low-stock SKUs.', ['commerce:read'], 1, 'woocommerce', true, { projectId: { type: 'string', description: 'Project ID' } }, ['projectId'], 'live'),
  tool('agentos.commerce.products.create_draft', 'Commerce & Payments', 'Draft a new store product listing without publishing live.', ['commerce:draft'], 2, 'woocommerce', false, { projectId: { type: 'string', description: 'Project ID' }, title: { type: 'string', description: 'Product title' } }, ['projectId', 'title'], 'live'),
  tool('agentos.commerce.products.request_update', 'Commerce & Payments', 'Request Level 3 human approval for live product price or catalog updates.', ['commerce:change:request'], 3, 'woocommerce', false, { projectId: { type: 'string', description: 'Project ID' }, productId: { type: 'string', description: 'Product ID' }, newPrice: { type: 'string', description: 'Proposed price bound to approval hash' } }, ['projectId', 'productId', 'newPrice'], 'live'),
  tool('agentos.payments.transaction.verify', 'Commerce & Payments', 'Verify a Paystack transaction status server-side.', ['payments:read'], 1, 'paystack', true, { projectId: { type: 'string', description: 'Project ID' }, reference: { type: 'string', description: 'Payment reference' } }, ['projectId', 'reference'], 'live'),
  tool('agentos.payments.refund.request', 'Commerce & Payments', 'Request Level 3 human approval to execute a customer refund.', ['payments:refund:request'], 3, 'paystack', false, { projectId: { type: 'string', description: 'Project ID' }, reference: { type: 'string', description: 'Transaction reference' }, amount: { type: 'string', description: 'Refund amount' }, reason: { type: 'string', description: 'Reason for refund' } }, ['projectId', 'reference', 'amount'], 'live'),

  // I. Scheduling, analytics, and audit
  tool('agentos.calendar.list', 'Scheduling & Analytics', 'List Content Calendar entries within an authorized project.', ['calendar:read'], 1, null, true, { projectId: { type: 'string', description: 'Optional project ID' } }),
  tool('agentos.calendar.create_item', 'Scheduling & Analytics', 'Schedule a new Content Calendar item.', ['calendar:write'], 2, null, false, { projectId: { type: 'string', description: 'Project ID' }, title: { type: 'string', description: 'Item title' }, scheduledDate: { type: 'string', description: 'ISO date YYYY-MM-DD' } }, ['projectId', 'title', 'scheduledDate']),
  tool('agentos.calendar.update_item', 'Scheduling & Analytics', 'Update status or date on a Content Calendar item.', ['calendar:write'], 2, null, true, { itemId: { type: 'string', description: 'Calendar item ID' }, status: { type: 'string', description: 'Updated status' } }, ['itemId']),
  tool('agentos.analytics.query', 'Scheduling & Analytics', 'Query enterprise KPI summaries for an authorized project.', ['analytics:read'], 1, null, true, { projectId: { type: 'string', description: 'Project ID' }, metric: { type: 'string', description: 'Metric name' } }, ['projectId']),
  tool('agentos.analytics.compare_periods', 'Scheduling & Analytics', 'Compare KPI performance across two date windows.', ['analytics:read'], 1, null, true, { projectId: { type: 'string', description: 'Project ID' }, windowA: { type: 'string', description: 'Baseline period' }, windowB: { type: 'string', description: 'Comparison period' } }, ['projectId']),
  tool('agentos.analytics.report.create', 'Scheduling & Analytics', 'Generate a structured analytics report draft.', ['analytics:read'], 1, null, false, { projectId: { type: 'string', description: 'Project ID' }, title: { type: 'string', description: 'Report title' } }, ['projectId', 'title']),
  tool('agentos.analytics.report.get', 'Scheduling & Analytics', 'Retrieve a previously created analytics report.', ['analytics:read'], 1, null, true, { reportId: { type: 'string', description: 'Report ID' } }, ['reportId']),
  tool('agentos.audit.activity.list', 'Scheduling & Analytics', 'Read PII-redacted execution and authorization audit history.', ['analytics:read'], 1, null, true, { projectId: { type: 'string', description: 'Optional project filter' } }),

  // J. Approval management (agents can only request/read, NEVER approve)
  tool('agentos.approvals.request', 'Approvals', 'Create a payload-bound human approval request. Agents can never self-approve.', ['tasks:write'], 2, null, false, { projectId: { type: 'string', description: 'Project ID' }, toolName: { type: 'string', description: 'Action requiring approval' }, summary: { type: 'string', description: 'Human-readable summary' } }, ['projectId', 'toolName', 'summary']),
  tool('agentos.approvals.get_status', 'Approvals', 'Check status of an existing human approval request.', ['tasks:read'], 1, null, true, { approvalId: { type: 'string', description: 'Approval request ID' } }, ['approvalId']),
];

export function findToolByName(name: string): AgentOsToolDefinition | undefined {
  return AGENTOS_TOOLS.find((t) => t.name === name);
}

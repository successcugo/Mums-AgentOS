import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { makeId, sha256PayloadHash } from './hash';
import type {
  AgentDoc,
  ApprovalDoc,
  AssetDoc,
  AuditDoc,
  CalendarDoc,
  ConnectorDoc,
  EnterpriseSnapshot,
  KnowledgeDoc,
  McpServerDoc,
  OAuthGrantDoc,
  ProjectDoc,
  ProjectSpecDoc,
  TaskDoc,
  WorkflowDoc,
  WorkspaceConfigDoc,
  WorkspaceDoc,
} from '../types';

export async function ensureUserProfile(user: User): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  const privRef = doc(db, 'users', user.uid, 'private', 'info');
  try {
    const snap = await getDoc(userRef);
    const displayName = (user.displayName || 'AgentOS Operator').slice(0, 120);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        role: 'owner',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const privSnap = await getDoc(privRef);
    if (!privSnap.exists() && user.email) {
      await setDoc(privRef, {
        uid: user.uid,
        email: user.email.slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function ensureDefaultWorkspace(uid: string): Promise<string> {
  const wsId = `ws-${uid.slice(0, 10)}-main`;
  try {
    const q = query(
      collection(db, 'workspaces'),
      where('ownerId', '==', uid),
      limit(1),
    );
    const existing = await getDocs(q);
    if (!existing.empty && existing.docs[0]) {
      return existing.docs[0].id;
    }
    await setDoc(doc(db, 'workspaces', wsId), {
      ownerId: uid,
      name: 'Mercy Digital Enterprise',
      description: 'Central operating workspace isolating your online brands, AI agents, MCP endpoints, and integrations.',
      mode: 'demo',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return wsId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${wsId}`);
  }
}

export async function upsertConnector(params: {
  uid: string;
  workspaceId: string;
  providerId: string;
  providerName: string;
  authMethod: ConnectorDoc['authMethod'];
  status: ConnectorDoc['status'];
  accountLabel: string;
  scopes: string[];
  projectIds: string[];
}): Promise<string> {
  const existingRows = await fetchOwned<ConnectorDoc>('connectors', params.uid, 40);
  const match = existingRows.find((c) => c.providerId === params.providerId);
  const lastVerifiedAt = new Date().toISOString();
  if (match) {
    await updateRecord('connectors', match.id, {
      status: params.status,
      accountLabel: params.accountLabel.slice(0, 160),
      scopes: params.scopes.slice(0, 40),
      projectIds: params.projectIds.slice(0, 30),
      lastVerifiedAt,
    });
    return match.id;
  }
  const id = `conn-${params.providerId}-${params.uid.slice(0, 6)}`;
  await createRecord('connectors', id, {
    ownerId: params.uid,
    workspaceId: params.workspaceId,
    providerId: params.providerId,
    providerName: params.providerName.slice(0, 120),
    authMethod: params.authMethod,
    status: params.status,
    accountLabel: params.accountLabel.slice(0, 160),
    scopes: params.scopes.slice(0, 40),
    projectIds: params.projectIds.slice(0, 30),
    lastVerifiedAt,
  });
  return id;
}

async function fetchOwned<T>(colName: string, uid: string, maxRows = 50): Promise<T[]> {
  try {
    const q = query(
      collection(db, colName),
      where('ownerId', '==', uid),
      limit(maxRows),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colName);
  }
}

export async function loadEnterpriseSnapshot(uid: string): Promise<EnterpriseSnapshot> {
  const [
    workspaces,
    projects,
    projectSpecs,
    agents,
    mcpServers,
    connectors,
    oauthGrants,
    workflows,
    tasks,
    approvals,
    knowledgeItems,
    calendarItems,
    assets,
    auditEvents,
    workspaceConfigs,
  ] = await Promise.all([
    fetchOwned<WorkspaceDoc>('workspaces', uid, 20),
    fetchOwned<ProjectDoc>('projects', uid, 50),
    fetchOwned<ProjectSpecDoc>('projectSpecs', uid, 80),
    fetchOwned<AgentDoc>('agents', uid, 50),
    fetchOwned<McpServerDoc>('mcpServers', uid, 40),
    fetchOwned<ConnectorDoc>('connectors', uid, 40),
    fetchOwned<OAuthGrantDoc>('oauthGrants', uid, 40),
    fetchOwned<WorkflowDoc>('workflows', uid, 50),
    fetchOwned<TaskDoc>('tasks', uid, 60),
    fetchOwned<ApprovalDoc>('approvals', uid, 60),
    fetchOwned<KnowledgeDoc>('knowledgeItems', uid, 60),
    fetchOwned<CalendarDoc>('calendarItems', uid, 60),
    fetchOwned<AssetDoc>('assets', uid, 60),
    fetchOwned<AuditDoc>('auditEvents', uid, 80),
    fetchOwned<WorkspaceConfigDoc>('workspaceConfigs', uid, 10),
  ]);

  return {
    workspaces,
    projects,
    projectSpecs,
    agents,
    mcpServers,
    connectors,
    oauthGrants,
    workflows,
    tasks,
    approvals,
    knowledgeItems,
    calendarItems,
    assets,
    auditEvents,
    workspaceConfigs,
  };
}

export async function createRecord(
  colName: string,
  id: string,
  data: Record<string, unknown>,
): Promise<void> {
  try {
    await setDoc(doc(db, colName, id), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${colName}/${id}`);
  }
}

export async function updateRecord(
  colName: string,
  id: string,
  patch: Record<string, unknown>,
): Promise<void> {
  try {
    await updateDoc(doc(db, colName, id), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${colName}/${id}`);
  }
}

export async function deleteRecord(colName: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, colName, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${colName}/${id}`);
  }
}

export async function logAuditEvent(params: {
  ownerId: string;
  workspaceId: string;
  projectId?: string;
  actor: string;
  action: string;
  domain: string;
  riskLevel: 1 | 2 | 3 | 4;
  outcome: AuditDoc['outcome'];
  details?: string;
}): Promise<void> {
  const id = makeId('aud');
  try {
    const payload: Record<string, unknown> = {
      ownerId: params.ownerId,
      workspaceId: params.workspaceId,
      actor: params.actor.slice(0, 120),
      action: params.action.slice(0, 120),
      domain: params.domain.slice(0, 64),
      riskLevel: params.riskLevel,
      outcome: params.outcome,
      createdAt: serverTimestamp(),
    };
    if (params.projectId) payload['projectId'] = params.projectId.slice(0, 128);
    if (params.details) payload['details'] = params.details.slice(0, 600);
    await setDoc(doc(db, 'auditEvents', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `auditEvents/${id}`);
  }
}

export async function seedEnterpriseDemoWorkspace(uid: string): Promise<string> {
  const snapshot = await loadEnterpriseSnapshot(uid);
  const wsId = snapshot.workspaces[0]?.id || `ws-${uid.slice(0, 10)}-main`;
  const existingIds = new Set<string>([
    ...snapshot.workspaces.map((d) => `workspaces/${d.id}`),
    ...snapshot.projects.map((d) => `projects/${d.id}`),
    ...snapshot.projectSpecs.map((d) => `projectSpecs/${d.id}`),
    ...snapshot.agents.map((d) => `agents/${d.id}`),
    ...snapshot.connectors.map((d) => `connectors/${d.id}`),
    ...snapshot.mcpServers.map((d) => `mcpServers/${d.id}`),
    ...snapshot.oauthGrants.map((d) => `oauthGrants/${d.id}`),
    ...snapshot.workflows.map((d) => `workflows/${d.id}`),
    ...snapshot.tasks.map((d) => `tasks/${d.id}`),
    ...snapshot.approvals.map((d) => `approvals/${d.id}`),
    ...snapshot.knowledgeItems.map((d) => `knowledgeItems/${d.id}`),
    ...snapshot.calendarItems.map((d) => `calendarItems/${d.id}`),
    ...snapshot.assets.map((d) => `assets/${d.id}`),
    ...snapshot.auditEvents.map((d) => `auditEvents/${d.id}`),
  ]);

  const batch = writeBatch(db);
  let writeCount = 0;
  const setIfMissing = (colName: string, id: string, data: Record<string, unknown>) => {
    const key = `${colName}/${id}`;
    if (existingIds.has(key)) return;
    existingIds.add(key);
    batch.set(doc(db, colName, id), data);
    writeCount += 1;
  };

  setIfMissing('workspaces', wsId, {
    ownerId: uid,
    name: 'Mercy Digital Enterprise',
    description: 'Central operating workspace isolating all online brands, media channels, commerce operations, and delegated AI agents.',
    mode: 'demo',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const projectsSeed = [
    {
      id: `proj-kvr-${uid.slice(0, 6)}`,
      name: 'KVR',
      category: 'editorial',
      summary: 'Editorial publication and brand flagship requiring strict voice review before public WordPress releases.',
      specTitle: 'KVR Editorial Constitution',
      audience: 'Readers seeking thoughtful editorial analysis and structured commentary.',
      brandRules: 'Maintain crisp journalistic tone. Attribute every factual reference. Avoid hype or sensational headlines.',
      contentInstructions: 'Structure drafts with thesis, verified context, takeaways, and concise summary.',
      prohibitedClaims: 'No unverified statistics, fabricated endorsements, or undisclosed sponsorships.',
      approvalRequirements: 'All public WordPress posts and Brevo broadcasts require Level 3 owner approval.',
      outputTemplate: 'Headline · Executive Brief · Key Findings · Sources · Call to Action',
    },
    {
      id: `proj-why-bible-${uid.slice(0, 6)}`,
      name: 'WHY BIBLE',
      category: 'media',
      summary: 'Scriptural explanation media channel producing researched YouTube scripts and study notes.',
      specTitle: 'WHY BIBLE Production Constitution',
      audience: 'Learners and families seeking clear, respectful biblical context and historical background.',
      brandRules: 'Keep explanations faithful to historical and textual context. Never merge tone with commerce brands.',
      contentInstructions: 'Include chapter references, plain-English context, and reflection questions.',
      prohibitedClaims: 'Avoid dogmatic speculation framed as fact or sensational clickbait titles.',
      approvalRequirements: 'Video upload requests and channel metadata edits require Level 3 approval.',
      outputTemplate: 'Video Hook · Scripture Context · Historical Note · Key Lesson · Description Draft',
    },
    {
      id: `proj-scripture-nuggets-${uid.slice(0, 6)}`,
      name: 'Scripture Nuggets',
      category: 'media',
      summary: 'Short-form devotional insights and daily media cards across social and email channels.',
      specTitle: 'Scripture Nuggets Production Constitution',
      audience: 'Daily readers looking for concise, uplifting devotional takeaways.',
      brandRules: 'Under 220 words per nugget. Warm, clear, unhurried editorial voice.',
      contentInstructions: 'Lead with verse citation, followed by a brief practical reflection and prayer prompt.',
      prohibitedClaims: 'No prosperity promises or unattributed quotations.',
      approvalRequirements: 'Batch scheduling to public feeds requires Level 3 review.',
      outputTemplate: 'Verse · Core Reflection · Today’s Application',
    },
    {
      id: `proj-natural-health-${uid.slice(0, 6)}`,
      name: 'Natural Health Benefits',
      category: 'research',
      summary: 'Evidence-grounded wellness research hub enforcing strict medical-safety disclaimers.',
      specTitle: 'Natural Health Benefits Research & Safety Constitution',
      audience: 'Health-conscious readers exploring nutrition and evidence-based habits.',
      brandRules: 'Cite peer-reviewed sources or public health institutions only. Keep tone objective and calm.',
      contentInstructions: 'Always distinguish preliminary studies from established clinical guidance.',
      prohibitedClaims: 'Never claim to cure, treat, diagnose, or prevent disease. Zero miracle-remedy wording.',
      approvalRequirements: 'Mandatory medical-safety disclaimer review and Level 3 approval before publishing.',
      outputTemplate: 'Topic Overview · Evidence Summary · Safety Notes · Disclaimer · Citations',
    },
    {
      id: `proj-money-map-${uid.slice(0, 6)}`,
      name: 'Money Behaviour Map',
      category: 'finance',
      summary: 'Behavioural finance education brand examining money habits and decision frameworks.',
      specTitle: 'Money Behaviour Map Brand Constitution',
      audience: 'Professionals and founders improving personal and business financial habits.',
      brandRules: 'Educational, calm, structured. Clearly label frameworks as educational, not licensed advice.',
      contentInstructions: 'Pair each concept with a concrete everyday behavioural scenario and checklist.',
      prohibitedClaims: 'No guaranteed returns, stock picks, or personalized investment advice.',
      approvalRequirements: 'Email series launches and downloadable templates require Level 3 review.',
      outputTemplate: 'Behaviour Pattern · Root Trigger · Practical Shift · Checklist',
    },
    {
      id: `proj-kitchenwhales-${uid.slice(0, 6)}`,
      name: 'KitchenWhales',
      category: 'commerce',
      summary: 'Online kitchenware storefront powered by WooCommerce and Paystack with strict pricing controls.',
      specTitle: 'KitchenWhales Commerce & Service Constitution',
      audience: 'Home cooks seeking durable, reliable kitchen equipment and transparent support.',
      brandRules: 'Highlight verified product specifications, care instructions, and accurate shipping windows.',
      contentInstructions: 'Keep customer replies polite, concise, and policy-accurate.',
      prohibitedClaims: 'No fake scarcity timers, fabricated reviews, or unauthorized discount promises.',
      approvalRequirements: 'Live price changes, inventory overrides, and Paystack refunds require Level 3 approval.',
      outputTemplate: 'Product Summary · Key Specs · Care Guide · Delivery & Support Note',
    },
  ];

  for (const p of projectsSeed) {
    setIfMissing('projects', p.id, {
      ownerId: uid,
      workspaceId: wsId,
      name: p.name,
      category: p.category,
      summary: p.summary,
      activeSpecVersion: 1,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setIfMissing('projectSpecs', `${p.id}-v1`, {
      ownerId: uid,
      workspaceId: wsId,
      projectId: p.id,
      version: 1,
      title: p.specTitle,
      audience: p.audience,
      brandRules: p.brandRules,
      contentInstructions: p.contentInstructions,
      prohibitedClaims: p.prohibitedClaims,
      approvalRequirements: p.approvalRequirements,
      outputTemplate: p.outputTemplate,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const agentsSeed = [
    {
      id: `agt-editorial-${uid.slice(0, 6)}`,
      name: 'Editorial Producer',
      provider: 'External MCP Client',
      protocol: 'mcp',
      role: 'Drafts KVR posts and Scripture Nuggets strictly inside assigned constitutions.',
      status: 'active',
      projectIds: [projectsSeed[0].id, projectsSeed[2].id],
      scopes: ['context:read', 'projects:read', 'specs:read', 'content:read', 'content:write', 'wordpress:draft', 'wordpress:publish:request'],
      maxRiskLevel: 3,
    },
    {
      id: `agt-media-${uid.slice(0, 6)}`,
      name: 'YouTube Script Analyst',
      provider: 'External MCP Client',
      protocol: 'mcp',
      role: 'Prepares WHY BIBLE episode scripts and reads YouTube analytics.',
      status: 'active',
      projectIds: [projectsSeed[1].id],
      scopes: ['context:read', 'specs:read', 'research:read', 'research:write', 'youtube:read', 'youtube:analytics', 'youtube:upload:request'],
      maxRiskLevel: 3,
    },
    {
      id: `agt-research-${uid.slice(0, 6)}`,
      name: 'Evidence Researcher',
      provider: 'Internal Workflow Agent',
      protocol: 'internal',
      role: 'Synthesizes peer-reviewed nutrition and behavioural finance briefs.',
      status: 'active',
      projectIds: [projectsSeed[3].id, projectsSeed[4].id],
      scopes: ['context:read', 'specs:read', 'knowledge:read', 'research:read', 'research:write', 'analytics:read'],
      maxRiskLevel: 2,
    },
    {
      id: `agt-commerce-${uid.slice(0, 6)}`,
      name: 'Store Operations Coordinator',
      provider: 'A2A Partner Adapter',
      protocol: 'a2a',
      role: 'Monitors KitchenWhales inventory summaries and drafts product updates.',
      status: 'paused',
      projectIds: [projectsSeed[5].id],
      scopes: ['context:read', 'specs:read', 'commerce:read', 'commerce:draft', 'commerce:change:request', 'payments:read'],
      maxRiskLevel: 3,
    },
  ];

  for (const a of agentsSeed) {
    setIfMissing('agents', a.id, {
      ownerId: uid,
      workspaceId: wsId,
      ...a,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const connectorsSeed: Array<{
    providerId: string;
    providerName: string;
    authMethod: ConnectorDoc['authMethod'];
    status: ConnectorDoc['status'];
    accountLabel: string;
    scopes: string[];
    projectIds: string[];
  }> = [
    {
      providerId: 'google_workspace',
      providerName: 'Google Workspace',
      authMethod: 'oauth2_pkce',
      status: 'demo',
      accountLabel: 'Demo · Not connected to live account',
      scopes: ['drive.readonly', 'documents.readonly', 'calendar.events'],
      projectIds: [projectsSeed[0].id, projectsSeed[1].id],
    },
    {
      providerId: 'youtube',
      providerName: 'YouTube Data & Analytics',
      authMethod: 'oauth2_pkce',
      status: 'demo',
      accountLabel: 'Demo · WHY BIBLE sandbox channel',
      scopes: ['youtube.readonly', 'yt-analytics.readonly'],
      projectIds: [projectsSeed[1].id, projectsSeed[2].id],
    },
    {
      providerId: 'wordpress',
      providerName: 'WordPress',
      authMethod: 'oauth2',
      status: 'demo',
      accountLabel: 'Demo · KVR editorial staging',
      scopes: ['posts:read', 'posts:draft'],
      projectIds: [projectsSeed[0].id, projectsSeed[3].id],
    },
    {
      providerId: 'woocommerce',
      providerName: 'WooCommerce',
      authMethod: 'api_key',
      status: 'not_configured',
      accountLabel: 'Requires REST API keys in Render env',
      scopes: ['read', 'write_drafts'],
      projectIds: [projectsSeed[5].id],
    },
    {
      providerId: 'brevo',
      providerName: 'Brevo Email',
      authMethod: 'api_key',
      status: 'not_configured',
      accountLabel: 'Requires BREVO_API_KEY in Render env',
      scopes: ['contacts:read', 'campaigns:draft'],
      projectIds: [projectsSeed[0].id, projectsSeed[4].id],
    },
    {
      providerId: 'paystack',
      providerName: 'Paystack Payments',
      authMethod: 'api_key',
      status: 'not_configured',
      accountLabel: 'Requires PAYSTACK_SECRET_KEY in Render env',
      scopes: ['transactions:verify'],
      projectIds: [projectsSeed[5].id],
    },
  ];

  for (const c of connectorsSeed) {
    setIfMissing('connectors', `conn-${c.providerId}-${uid.slice(0, 6)}`, {
      ownerId: uid,
      workspaceId: wsId,
      ...c,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  setIfMissing('mcpServers', `mcp-out-research-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    name: 'Demo Citation Index MCP',
    provider: 'Sample Remote Server',
    endpointUrl: 'https://example.org/mcp',
    authType: 'none_demo',
    status: 'demo',
    discoveredTools: [
      { name: 'citations.search', description: 'Find peer-reviewed references by keyword.', riskLevel: 1 },
      { name: 'citations.fetch_abstract', description: 'Fetch structured publication metadata.', riskLevel: 1 },
    ],
    enabledTools: ['citations.search'],
    grantedScopes: ['research:read'],
    lastTestedAt: new Date().toISOString(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  setIfMissing('oauthGrants', `grant-editorial-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    clientId: 'demo.editorial.client',
    clientName: 'Editorial Producer Client (Demo)',
    provider: 'External MCP',
    projectIds: [projectsSeed[0].id, projectsSeed[2].id],
    scopes: ['context:read', 'specs:read', 'content:write', 'wordpress:draft', 'wordpress:publish:request'],
    mode: 'demo',
    status: 'active',
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const wf1 = `wf-kvr-article-${uid.slice(0, 6)}`;
  const wf2 = `wf-why-episode-${uid.slice(0, 6)}`;
  const wf3 = `wf-kw-catalog-${uid.slice(0, 6)}`;
  setIfMissing('workflows', wf1, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[0].id,
    name: 'KVR Draft-to-Approval Pipeline',
    triggerType: 'manual',
    assignedAgentId: agentsSeed[0].id,
    steps: ['Load KVR active constitution', 'Validate prohibited claims', 'Create WordPress draft', 'Queue Level 3 publish approval'],
    requiresApproval: true,
    status: 'active',
    runCount: 4,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('workflows', wf2, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[1].id,
    name: 'WHY BIBLE Episode Prep',
    triggerType: 'external_scheduler',
    assignedAgentId: agentsSeed[1].id,
    steps: ['Search approved context notes', 'Draft episode script', 'Prepare YouTube metadata', 'Request upload approval'],
    requiresApproval: true,
    status: 'active',
    runCount: 2,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('workflows', wf3, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[5].id,
    name: 'KitchenWhales Weekly Inventory Review',
    triggerType: 'external_scheduler',
    assignedAgentId: agentsSeed[3].id,
    steps: ['Read WooCommerce stock summary', 'Flag low-stock SKUs', 'Draft supplier restock brief'],
    requiresApproval: false,
    status: 'draft',
    runCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  setIfMissing('tasks', `task-1-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[0].id,
    title: 'Draft Q1 editorial retrospective post',
    objective: 'Compile verified project milestones into a structured KVR draft without publishing live.',
    specVersion: 1,
    assignedAgentId: agentsSeed[0].id,
    allowedTools: ['agentos.specs.get_active', 'agentos.content.create_draft', 'agentos.wordpress.create_draft'],
    riskLevel: 2,
    status: 'in_progress',
    idempotencyKey: 'kvr-q1-retro-001',
    deadline: '2026-12-28',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('tasks', `task-2-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[1].id,
    title: 'Research historical context for Episode 14',
    objective: 'Prepare textual context notes and cite two primary historical references.',
    specVersion: 1,
    assignedAgentId: agentsSeed[1].id,
    allowedTools: ['agentos.specs.get_active', 'agentos.research.save'],
    riskLevel: 1,
    status: 'completed',
    idempotencyKey: 'wb-ep14-research-001',
    deliverableSummary: 'Completed 900-word background brief with chapter citations and outline.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('tasks', `task-3-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[3].id,
    title: 'Audit sleep nutrition brief for medical disclaimers',
    objective: 'Confirm draft separates preliminary findings from clinical guidance.',
    specVersion: 1,
    assignedAgentId: agentsSeed[2].id,
    allowedTools: ['agentos.content.validate'],
    riskLevel: 2,
    status: 'awaiting_approval',
    idempotencyKey: 'nhb-sleep-audit-002',
    deadline: '2026-12-30',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('tasks', `task-4-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[5].id,
    title: 'Prepare product care guide for cast-iron skillet',
    objective: 'Draft WooCommerce specification card strictly following KitchenWhales brand constitution.',
    specVersion: 1,
    assignedAgentId: agentsSeed[3].id,
    allowedTools: ['agentos.commerce.products.get', 'agentos.commerce.products.create_draft'],
    riskLevel: 2,
    status: 'queued',
    idempotencyKey: 'kw-skillet-care-001',
    deadline: '2027-01-04',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const payload1 = JSON.stringify({ project: 'KVR', postId: 'draft-412', title: 'Building Resilient Digital Operations' });
  const payload2 = JSON.stringify({ project: 'KitchenWhales', productId: 'sku-904', oldPrice: '$49.00', newPrice: '$54.00' });
  const payload3 = JSON.stringify({ project: 'WHY BIBLE', videoTitle: 'Episode 14: Historical Context Study', visibility: 'unlisted_first' });
  const [hash1, hash2, hash3] = await Promise.all([
    sha256PayloadHash(payload1),
    sha256PayloadHash(payload2),
    sha256PayloadHash(payload3),
  ]);

  setIfMissing('approvals', `app-wp-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[0].id,
    toolName: 'agentos.wordpress.request_publish',
    summary: 'Publish KVR draft #412 ("Building Resilient Digital Operations") to WordPress.',
    requestedByAgent: 'Editorial Producer',
    riskLevel: 3,
    payloadPreview: payload1,
    payloadHash: hash1,
    mode: 'demo',
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('approvals', `app-kw-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[5].id,
    toolName: 'agentos.commerce.products.request_update',
    summary: 'Update live WooCommerce price for SKU-904 from $49.00 to $54.00.',
    requestedByAgent: 'Store Operations Coordinator',
    riskLevel: 3,
    payloadPreview: payload2,
    payloadHash: hash2,
    mode: 'demo',
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('approvals', `app-yt-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[1].id,
    toolName: 'agentos.youtube.request_upload',
    summary: 'Queue WHY BIBLE Episode 14 upload (unlisted review state first).',
    requestedByAgent: 'YouTube Script Analyst',
    riskLevel: 3,
    payloadPreview: payload3,
    payloadHash: hash3,
    mode: 'demo',
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  setIfMissing('knowledgeItems', `know-1-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[0].id,
    title: 'KVR Style & Attribution Checklist',
    kind: 'policy',
    summary: 'Verify two independent sources for every statistical claim and keep paragraph length under four sentences.',
    sourceUrl: 'https://developer.wordpress.org/rest-api/',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('knowledgeItems', `know-2-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[3].id,
    title: 'Mandatory Health Disclaimer Template',
    kind: 'template',
    summary: 'All Natural Health Benefits articles must state educational intent and advise consulting qualified clinicians.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  setIfMissing('calendarItems', `cal-1-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[0].id,
    title: 'Building Resilient Digital Operations',
    channel: 'wordpress',
    scheduledDate: '2026-12-23',
    status: 'in_review',
    ownerAgent: 'Editorial Producer',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('calendarItems', `cal-2-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[1].id,
    title: 'Episode 14: Historical Context Study',
    channel: 'youtube',
    scheduledDate: '2026-12-26',
    status: 'draft',
    ownerAgent: 'YouTube Script Analyst',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('calendarItems', `cal-3-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[4].id,
    title: 'End-of-Year Spending Audit Newsletter',
    channel: 'email',
    scheduledDate: '2026-12-29',
    status: 'idea',
    ownerAgent: 'Evidence Researcher',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  setIfMissing('assets', `ast-1-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[1].id,
    name: 'Episode 14 Thumbnail Concept (External URL)',
    assetType: 'image',
    externalUrl: 'https://drive.google.com',
    provider: 'Google Drive (Metadata Only)',
    notes: 'Stored externally to keep Render Free Tier stateless and avoid paid Firebase Storage buckets.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  setIfMissing('assets', `ast-2-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    projectId: projectsSeed[5].id,
    name: 'KitchenWhales Care Sheet PDF Reference',
    assetType: 'document',
    externalUrl: 'https://docs.google.com',
    provider: 'External Document Host',
    notes: 'Attached to SKU-904 product listing drafts.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  setIfMissing('auditEvents', `aud-seed-${uid.slice(0, 6)}`, {
    ownerId: uid,
    workspaceId: wsId,
    actor: 'Owner',
    action: 'workspace.seed_demo',
    domain: 'Workspace',
    riskLevel: 1,
    outcome: 'allowed',
    details: 'Initialized Stage 1 Demo enterprise workspace with 6 isolated brand projects and constitutions.',
    createdAt: serverTimestamp(),
  });

  if (writeCount > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'seedEnterpriseDemoWorkspace');
    }
  }
  return wsId;
}

import { computeCanonicalPayloadHash, redactSensitiveText } from '../security/crypto.ts';
import { findToolByName } from './toolRegistry.ts';
import { getAppConfig } from '../config.ts';
import { resolveProviderCreds, validateSafeStoreUrl } from '../integrationsRouter.ts';
import {
  getUserCredential,
  listUserCredentialSummaries,
  listUserWorkspacesViaRest,
  type VaultSecretFields,
} from '../security/firestoreVault.ts';
import { PROVIDER_CATALOG } from '../connectors/catalog.ts';

export interface CallerContext {
  clientId: string;
  ownerUid?: string;
  ownerEmail?: string;
  firebaseIdToken?: string;
  scopes: string[];
  allowedProjectIds: string[];
  isAdmin: boolean;
  mode: 'demo' | 'live';
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  outcome: 'allowed' | 'blocked' | 'approval_required' | 'not_configured' | 'demo_executed';
  reason: string;
  riskLevel: number;
  payloadHash: string;
  mode: 'demo' | 'live';
  result?: Record<string, unknown>;
}

function safeJsonSanitize(value: unknown): unknown {
  try {
    return JSON.parse(redactSensitiveText(JSON.stringify(value)));
  } catch {
    return { redacted: true };
  }
}

async function loadUserProviderFields(
  caller: CallerContext,
  providerId: string,
): Promise<{ fields: VaultSecretFields; accountLabel: string }> {
  if (!caller.ownerUid || !caller.firebaseIdToken) {
    return { fields: {}, accountLabel: '' };
  }
  try {
    const doc = await getUserCredential(caller.ownerUid, providerId, caller.firebaseIdToken);
    if (!doc) return { fields: {}, accountLabel: '' };
    return { fields: doc.fields || {}, accountLabel: doc.accountLabel || '' };
  } catch {
    return { fields: {}, accountLabel: '' };
  }
}

async function executeWordPressTool(
  toolName: string,
  args: Record<string, unknown>,
  fields: VaultSecretFields,
  accountLabel: string,
): Promise<{ ok: boolean; notConfigured?: boolean; reason: string; data?: Record<string, unknown> }> {
  const signal = AbortSignal.timeout(10_000);

  // Branch A: Self-Hosted WordPress REST API (Application Password)
  if (fields.wpSiteUrl && fields.wpUsername && fields.wpAppPassword) {
    const safeSite = validateSafeStoreUrl(fields.wpSiteUrl);
    if (!safeSite) {
      return { ok: false, reason: 'Saved WordPress Site URL must be a public HTTPS URL.' };
    }
    const cleanPass = fields.wpAppPassword.replace(/\s+/g, '');
    const basic = Buffer.from(`${fields.wpUsername.trim()}:${cleanPass}`, 'utf8').toString('base64');
    const headers = {
      Authorization: `Basic ${basic}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };

    if (toolName === 'agentos.wordpress.list_posts') {
      const status = typeof args['status'] === 'string' ? args['status'] : 'publish,draft';
      const url = new URL(`/wp-json/wp/v2/posts?per_page=20&status=${encodeURIComponent(status)}`, safeSite);
      const resp = await fetch(url.toString(), { headers, signal });
      if (!resp.ok) return { ok: false, reason: `Self-hosted WordPress returned HTTP ${resp.status}.` };
      const list = (await resp.json()) as Array<{ id: number; title?: { rendered?: string }; status: string; link: string; date: string }>;
      return {
        ok: true,
        reason: `Fetched posts from self-hosted WordPress (${safeSite.hostname}).`,
        data: {
          site: safeSite.hostname,
          found: list.length,
          posts: list.map((p) => ({ id: p.id, title: p.title?.rendered || '', status: p.status, url: p.link, date: p.date })),
        },
      };
    }

    if (toolName === 'agentos.wordpress.get_post') {
      const postId = encodeURIComponent(String(args['postId'] || '').trim());
      if (!postId) return { ok: false, reason: 'postId is required.' };
      const url = new URL(`/wp-json/wp/v2/posts/${postId}`, safeSite);
      const resp = await fetch(url.toString(), { headers, signal });
      if (!resp.ok) return { ok: false, reason: `Self-hosted WordPress returned HTTP ${resp.status}.` };
      const p = (await resp.json()) as { id: number; title?: { rendered?: string }; status: string; link: string; excerpt?: { rendered?: string }; date: string };
      return {
        ok: true,
        reason: 'Fetched WordPress post.',
        data: { id: p.id, title: p.title?.rendered || '', status: p.status, url: p.link, excerpt: p.excerpt?.rendered || '', date: p.date },
      };
    }

    if (toolName === 'agentos.wordpress.create_draft') {
      const title = String(args['title'] || '').trim();
      if (!title) return { ok: false, reason: 'title is required.' };
      const url = new URL('/wp-json/wp/v2/posts', safeSite);
      const resp = await fetch(url.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title,
          content: typeof args['content'] === 'string' ? args['content'] : '',
          status: 'draft',
        }),
        signal,
      });
      if (!resp.ok) return { ok: false, reason: `WordPress draft creation failed (HTTP ${resp.status}).` };
      const p = (await resp.json()) as { id: number; title?: { rendered?: string }; status: string; link: string };
      return {
        ok: true,
        reason: 'Created WordPress draft post (not published publicly).',
        data: { id: p.id, title: p.title?.rendered || title, status: p.status, url: p.link },
      };
    }

    if (toolName === 'agentos.wordpress.update_draft') {
      const postId = encodeURIComponent(String(args['postId'] || '').trim());
      if (!postId) return { ok: false, reason: 'postId is required.' };
      const body: Record<string, string> = { status: 'draft' };
      if (typeof args['title'] === 'string') body.title = args['title'];
      if (typeof args['content'] === 'string') body.content = args['content'];
      const url = new URL(`/wp-json/wp/v2/posts/${postId}`, safeSite);
      const resp = await fetch(url.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });
      if (!resp.ok) return { ok: false, reason: `WordPress draft update failed (HTTP ${resp.status}).` };
      const p = (await resp.json()) as { id: number; title?: { rendered?: string }; status: string; link: string };
      return {
        ok: true,
        reason: 'Updated WordPress draft post.',
        data: { id: p.id, title: p.title?.rendered || '', status: p.status, url: p.link },
      };
    }

    return { ok: false, reason: `WordPress handler not implemented for ${toolName}.` };
  }

  // Branch B: WordPress.com OAuth 2.0
  const accessToken = fields.oauthAccessToken;
  if (!accessToken) {
    return {
      ok: false,
      notConfigured: true,
      reason: 'WordPress is not connected in your account vault. Open Integrations → WordPress → choose either Self-Hosted (Application Password) or WordPress.com (OAuth App).',
    };
  }
  const blogId = fields.metadata?.blogId;
  if (!blogId) {
    return {
      ok: false,
      notConfigured: true,
      reason: 'WordPress.com connection is missing a target blogId. Reauthorize WordPress in Integrations.',
    };
  }
  const base = `https://public-api.wordpress.com/rest/v1.1/sites/${encodeURIComponent(blogId)}`;
  const authHeaders = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' };

  if (toolName === 'agentos.wordpress.list_posts') {
    const status = typeof args['status'] === 'string' ? args['status'] : 'publish,draft';
    const resp = await fetch(`${base}/posts?number=20&status=${encodeURIComponent(status)}`, { headers: authHeaders, signal });
    if (!resp.ok) return { ok: false, reason: `WordPress API returned HTTP ${resp.status}.` };
    const json = (await resp.json()) as { found?: number; posts?: Array<{ ID: number; title: string; status: string; URL: string; date: string }> };
    return {
      ok: true,
      reason: 'Fetched posts from your live WordPress.com site.',
      data: {
        site: accountLabel,
        found: json.found ?? 0,
        posts: (json.posts || []).map((p) => ({ id: p.ID, title: p.title, status: p.status, url: p.URL, date: p.date })),
      },
    };
  }

  if (toolName === 'agentos.wordpress.get_post') {
    const postId = String(args['postId'] || '').trim();
    if (!postId) return { ok: false, reason: 'postId is required.' };
    const resp = await fetch(`${base}/posts/${encodeURIComponent(postId)}`, { headers: authHeaders, signal });
    if (!resp.ok) return { ok: false, reason: `WordPress API returned HTTP ${resp.status}.` };
    const p = (await resp.json()) as { ID?: number; title?: string; status?: string; URL?: string; excerpt?: string; date?: string };
    return {
      ok: true,
      reason: 'Fetched WordPress post.',
      data: { id: p.ID, title: p.title, status: p.status, url: p.URL, excerpt: p.excerpt, date: p.date },
    };
  }

  if (toolName === 'agentos.wordpress.create_draft') {
    const title = String(args['title'] || '').trim();
    if (!title) return { ok: false, reason: 'title is required.' };
    const resp = await fetch(`${base}/posts/new`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        content: typeof args['content'] === 'string' ? args['content'] : '',
        status: 'draft',
      }),
      signal,
    });
    if (!resp.ok) return { ok: false, reason: `WordPress draft creation failed (HTTP ${resp.status}).` };
    const p = (await resp.json()) as { ID?: number; title?: string; status?: string; URL?: string };
    return {
      ok: true,
      reason: 'Created WordPress draft post (not published publicly).',
      data: { id: p.ID, title: p.title, status: p.status, url: p.URL },
    };
  }

  if (toolName === 'agentos.wordpress.update_draft') {
    const postId = String(args['postId'] || '').trim();
    if (!postId) return { ok: false, reason: 'postId is required.' };
    const body: Record<string, string> = { status: 'draft' };
    if (typeof args['title'] === 'string') body.title = args['title'];
    if (typeof args['content'] === 'string') body.content = args['content'];
    const resp = await fetch(`${base}/posts/${encodeURIComponent(postId)}`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!resp.ok) return { ok: false, reason: `WordPress draft update failed (HTTP ${resp.status}).` };
    const p = (await resp.json()) as { ID?: number; title?: string; status?: string; URL?: string };
    return {
      ok: true,
      reason: 'Updated WordPress draft post.',
      data: { id: p.ID, title: p.title, status: p.status, url: p.URL },
    };
  }

  return { ok: false, reason: `WordPress handler not implemented for ${toolName}.` };
}

async function executeYouTubeTool(
  toolName: string,
  args: Record<string, unknown>,
  fields: VaultSecretFields,
  accountLabel: string,
): Promise<{ ok: boolean; notConfigured?: boolean; reason: string; data?: Record<string, unknown> }> {
  const accessToken = fields.oauthAccessToken;
  if (!accessToken) {
    return {
      ok: false,
      notConfigured: true,
      reason: 'YouTube is not connected in your account vault. Open Integrations → YouTube → save Client ID/Secret and click Authorize with OAuth.',
    };
  }
  const signal = AbortSignal.timeout(10_000);
  const authHeaders = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' };

  if (toolName === 'agentos.youtube.list_videos') {
    const resp = await fetch('https://www.googleapis.com/youtube/v3/search?part=snippet&forMine=true&type=video&maxResults=15', {
      headers: authHeaders,
      signal,
    });
    if (!resp.ok) return { ok: false, reason: `YouTube Data API returned HTTP ${resp.status}.` };
    const json = (await resp.json()) as { items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string; publishedAt?: string } }> };
    return {
      ok: true,
      reason: 'Fetched videos from your authorised YouTube channel.',
      data: {
        channel: accountLabel,
        videos: (json.items || []).map((v) => ({
          videoId: v.id?.videoId,
          title: v.snippet?.title,
          publishedAt: v.snippet?.publishedAt,
        })),
      },
    };
  }

  if (toolName === 'agentos.youtube.analytics.get') {
    const resp = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', {
      headers: authHeaders,
      signal,
    });
    if (!resp.ok) return { ok: false, reason: `YouTube API returned HTTP ${resp.status}.` };
    const json = (await resp.json()) as {
      items?: Array<{
        snippet?: { title?: string };
        statistics?: { viewCount?: string; subscriberCount?: string; videoCount?: string };
      }>;
    };
    const ch = json.items?.[0];
    return {
      ok: true,
      reason: 'Fetched live YouTube channel statistics.',
      data: {
        channelTitle: ch?.snippet?.title || accountLabel,
        statistics: ch?.statistics || {},
      },
    };
  }

  if (toolName === 'agentos.youtube.prepare_upload') {
    const title = String(args['title'] || '').trim();
    const description = String(args['description'] || '').trim();
    return {
      ok: true,
      reason: 'Validated YouTube upload metadata. Use agentos.youtube.request_upload for Level 3 approval.',
      data: {
        channel: accountLabel,
        titleLength: title.length,
        descriptionLength: description.length,
        valid: title.length > 0 && title.length <= 100 && description.length <= 5000,
      },
    };
  }

  return { ok: false, reason: `YouTube handler not implemented for ${toolName}.` };
}

async function executeBrevoTool(
  toolName: string,
  args: Record<string, unknown>,
  fields: VaultSecretFields,
): Promise<{ ok: boolean; notConfigured?: boolean; reason: string; data?: Record<string, unknown> }> {
  const apiKey = resolveProviderCreds('brevo', fields).apiKey || '';
  if (!apiKey) {
    return {
      ok: false,
      notConfigured: true,
      reason: 'Save your Brevo API Key in Integrations → Brevo Email first.',
    };
  }
  const signal = AbortSignal.timeout(10_000);
  const headers = { 'api-key': apiKey, Accept: 'application/json', 'Content-Type': 'application/json' };

  if (toolName === 'agentos.email.contacts.search') {
    const resp = await fetch('https://api.brevo.com/v3/contacts?limit=10', { headers, signal });
    if (!resp.ok) return { ok: false, reason: `Brevo API returned HTTP ${resp.status}.` };
    const json = (await resp.json()) as { count?: number; contacts?: Array<{ id?: number; listIds?: number[]; emailBlacklisted?: boolean }> };
    return {
      ok: true,
      reason: 'Fetched PII-minimized Brevo audience summary.',
      data: {
        totalContacts: json.count ?? 0,
        sampleCount: json.contacts?.length ?? 0,
        contacts: (json.contacts || []).map((c) => ({
          id: c.id,
          listIds: c.listIds,
          emailBlacklisted: c.emailBlacklisted,
        })),
      },
    };
  }

  if (toolName === 'agentos.email.performance.get') {
    const resp = await fetch('https://api.brevo.com/v3/emailCampaigns?limit=10&sort=desc', { headers, signal });
    if (!resp.ok) return { ok: false, reason: `Brevo API returned HTTP ${resp.status}.` };
    const json = (await resp.json()) as { campaigns?: Array<{ id?: number; name?: string; status?: string; statistics?: unknown }> };
    return {
      ok: true,
      reason: 'Fetched live Brevo campaign performance.',
      data: {
        campaigns: (json.campaigns || []).map((c) => ({
          id: c.id,
          name: c.name,
          status: c.status,
          statistics: c.statistics,
        })),
      },
    };
  }

  if (toolName === 'agentos.email.campaign.create_draft') {
    const subject = String(args['subject'] || '').trim();
    if (!subject) return { ok: false, reason: 'subject is required.' };
    const resp = await fetch('https://api.brevo.com/v3/emailCampaigns', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: `AgentOS Draft: ${subject}`.slice(0, 120),
        subject,
        htmlContent: typeof args['htmlContent'] === 'string' ? args['htmlContent'] : `<p>${subject}</p>`,
      }),
      signal,
    });
    if (!resp.ok) return { ok: false, reason: `Brevo draft creation failed (HTTP ${resp.status}).` };
    const json = (await resp.json()) as { id?: number };
    return {
      ok: true,
      reason: 'Created draft email campaign in Brevo (not sent).',
      data: { campaignId: json.id, subject, status: 'draft' },
    };
  }

  return { ok: false, reason: `Brevo handler not implemented for ${toolName}.` };
}

async function executeWooCommerceTool(
  toolName: string,
  args: Record<string, unknown>,
  fields: VaultSecretFields,
): Promise<{ ok: boolean; notConfigured?: boolean; reason: string; data?: Record<string, unknown> }> {
  const creds = resolveProviderCreds('woocommerce', fields);
  const storeUrlRaw = creds.storeUrl || '';
  const ck = creds.consumerKey || '';
  const cs = creds.consumerSecret || '';
  if (!storeUrlRaw || !ck || !cs) {
    return {
      ok: false,
      notConfigured: true,
      reason: 'Save your WooCommerce Store URL, Consumer Key, and Consumer Secret in Integrations → WooCommerce first.',
    };
  }
  const safeStore = validateSafeStoreUrl(storeUrlRaw);
  if (!safeStore) {
    return { ok: false, reason: 'WooCommerce Store URL must be a valid public HTTPS URL.' };
  }
  const signal = AbortSignal.timeout(10_000);
  const basic = Buffer.from(`${ck}:${cs}`, 'utf8').toString('base64');
  const headers = { Authorization: `Basic ${basic}`, Accept: 'application/json', 'Content-Type': 'application/json' };

  if (toolName === 'agentos.commerce.products.list' || toolName === 'agentos.commerce.inventory.get') {
    const endpoint = new URL('/wp-json/wc/v3/products?per_page=20', safeStore);
    const resp = await fetch(endpoint.toString(), { headers, signal });
    if (!resp.ok) return { ok: false, reason: `WooCommerce API returned HTTP ${resp.status}.` };
    const list = (await resp.json()) as Array<{ id: number; name: string; sku: string; price: string; status: string; stock_status: string; stock_quantity: number | null }>;
    return {
      ok: true,
      reason: 'Fetched live WooCommerce product catalog.',
      data: {
        store: safeStore.hostname,
        count: list.length,
        products: list.map((p) => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          price: p.price,
          status: p.status,
          stockStatus: p.stock_status,
          stockQuantity: p.stock_quantity,
        })),
      },
    };
  }

  if (toolName === 'agentos.commerce.products.get') {
    const productId = encodeURIComponent(String(args['productId'] || '').trim());
    if (!productId) return { ok: false, reason: 'productId is required.' };
    const endpoint = new URL(`/wp-json/wc/v3/products/${productId}`, safeStore);
    const resp = await fetch(endpoint.toString(), { headers, signal });
    if (!resp.ok) return { ok: false, reason: `WooCommerce API returned HTTP ${resp.status}.` };
    const p = (await resp.json()) as { id: number; name: string; sku: string; price: string; status: string; stock_status: string };
    return {
      ok: true,
      reason: 'Fetched live WooCommerce product.',
      data: { id: p.id, name: p.name, sku: p.sku, price: p.price, status: p.status, stockStatus: p.stock_status },
    };
  }

  if (toolName === 'agentos.commerce.orders.get_summary') {
    const endpoint = new URL('/wp-json/wc/v3/orders?per_page=20', safeStore);
    const resp = await fetch(endpoint.toString(), { headers, signal });
    if (!resp.ok) return { ok: false, reason: `WooCommerce API returned HTTP ${resp.status}.` };
    const orders = (await resp.json()) as Array<{ status: string; total: string; currency: string }>;
    const byStatus: Record<string, number> = {};
    let revenueTotal = 0;
    for (const o of orders) {
      byStatus[o.status] = (byStatus[o.status] || 0) + 1;
      revenueTotal += Number(o.total) || 0;
    }
    return {
      ok: true,
      reason: 'Fetched PII-minimized WooCommerce order summary.',
      data: {
        store: safeStore.hostname,
        orderCountSample: orders.length,
        currency: orders[0]?.currency || 'USD',
        revenueSample: Number(revenueTotal.toFixed(2)),
        byStatus,
      },
    };
  }

  if (toolName === 'agentos.commerce.products.create_draft') {
    const title = String(args['title'] || '').trim();
    if (!title) return { ok: false, reason: 'title is required.' };
    const endpoint = new URL('/wp-json/wc/v3/products', safeStore);
    const resp = await fetch(endpoint.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: title, status: 'draft', type: 'simple' }),
      signal,
    });
    if (!resp.ok) return { ok: false, reason: `WooCommerce draft creation failed (HTTP ${resp.status}).` };
    const p = (await resp.json()) as { id: number; name: string; status: string };
    return {
      ok: true,
      reason: 'Created WooCommerce draft product (not published live).',
      data: { id: p.id, name: p.name, status: p.status },
    };
  }

  return { ok: false, reason: `WooCommerce handler not implemented for ${toolName}.` };
}

async function executePaystackTool(
  toolName: string,
  args: Record<string, unknown>,
  fields: VaultSecretFields,
): Promise<{ ok: boolean; notConfigured?: boolean; reason: string; data?: Record<string, unknown> }> {
  const secret = resolveProviderCreds('paystack', fields).apiKey || '';
  if (!secret) {
    return {
      ok: false,
      notConfigured: true,
      reason: 'Save your Paystack Secret Key in Integrations → Paystack Payments first.',
    };
  }
  if (toolName === 'agentos.payments.transaction.verify') {
    const reference = String(args['reference'] || '').trim();
    if (!reference) return { ok: false, reason: 'reference is required.' };
    const resp = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      },
    );
    const json = (await resp.json()) as {
      status?: boolean;
      message?: string;
      data?: { status?: string; amount?: number; currency?: string; channel?: string; paid_at?: string; reference?: string };
    };
    if (!resp.ok || !json.status || !json.data) {
      return { ok: false, reason: json.message || `Paystack returned HTTP ${resp.status}.` };
    }
    return {
      ok: true,
      reason: 'Verified Paystack transaction status server-side.',
      data: {
        reference: json.data.reference,
        status: json.data.status,
        amountMajor: typeof json.data.amount === 'number' ? json.data.amount / 100 : undefined,
        currency: json.data.currency,
        channel: json.data.channel,
        paidAt: json.data.paid_at,
      },
    };
  }
  return { ok: false, reason: `Paystack handler not implemented for ${toolName}.` };
}

export async function evaluateAndExecuteTool(
  toolName: string,
  args: Record<string, unknown>,
  caller: CallerContext,
): Promise<PolicyEvaluationResult> {
  const cfg = getAppConfig();
  const payloadHash = computeCanonicalPayloadHash({ toolName, args });
  const tool = findToolByName(toolName);

  if (!tool) {
    return {
      allowed: false,
      outcome: 'blocked',
      reason: `Tool "${toolName}" is not registered in the AgentOS Tool Registry.`,
      riskLevel: 4,
      payloadHash,
      mode: cfg.mode,
    };
  }

  // 1. Scope check (least privilege)
  const missingScopes = tool.requiredScopes.filter((s) => !caller.scopes.includes(s));
  if (missingScopes.length > 0 && !caller.isAdmin) {
    return {
      allowed: false,
      outcome: 'blocked',
      reason: `Missing required OAuth scopes: ${missingScopes.join(', ')}.`,
      riskLevel: tool.riskLevel,
      payloadHash,
      mode: cfg.mode,
    };
  }

  // 2. Project isolation check
  const requestedProjectId =
    typeof args['projectId'] === 'string' ? args['projectId'] : null;
  if (
    requestedProjectId &&
    caller.allowedProjectIds.length > 0 &&
    !caller.allowedProjectIds.includes('*') &&
    !caller.allowedProjectIds.includes(requestedProjectId)
  ) {
    return {
      allowed: false,
      outcome: 'blocked',
      reason: `Project isolation denied access to "${requestedProjectId}". Grant does not include this project.`,
      riskLevel: tool.riskLevel,
      payloadHash,
      mode: cfg.mode,
    };
  }

  // 3. Risk assessment & Level 4 admin gate
  if (tool.riskLevel === 4 && !caller.isAdmin) {
    return {
      allowed: false,
      outcome: 'blocked',
      reason: 'Level 4 administrative operation requires an authorized human administrator.',
      riskLevel: 4,
      payloadHash,
      mode: cfg.mode,
    };
  }

  // 4. Level 3 human approval gate (never bypassable)
  if (tool.riskLevel === 3) {
    return {
      allowed: false,
      outcome: 'approval_required',
      reason: `Level 3 sensitive action "${tool.name}" requires explicit human approval bound to payload hash ${payloadHash.slice(0, 19)}….`,
      riskLevel: 3,
      payloadHash,
      mode: cfg.mode,
      result: {
        status: 'approval_required',
        approvalPolicy: tool.approvalPolicy,
        payloadHash,
        boundTool: tool.name,
        note: 'Agents may request approval and poll status, never self-approve. Review and approve in the AgentOS dashboard.',
      },
    };
  }

  // 5. Real multi-user execution using THAT user's Firestore encrypted vault
  try {
    if (tool.connectorDependency) {
      const { fields, accountLabel } = await loadUserProviderFields(caller, tool.connectorDependency);
      if (tool.connectorDependency === 'wordpress') {
        const r = await executeWordPressTool(tool.name, args, fields, accountLabel);
        return {
          allowed: r.ok,
          outcome: r.ok ? 'allowed' : r.notConfigured ? 'not_configured' : 'blocked',
          reason: r.reason,
          riskLevel: tool.riskLevel,
          payloadHash,
          mode: cfg.mode,
          result: r.data ? { status: 'ok', data: safeJsonSanitize(r.data) } : undefined,
        };
      }
      if (tool.connectorDependency === 'youtube') {
        const r = await executeYouTubeTool(tool.name, args, fields, accountLabel);
        return {
          allowed: r.ok,
          outcome: r.ok ? 'allowed' : r.notConfigured ? 'not_configured' : 'blocked',
          reason: r.reason,
          riskLevel: tool.riskLevel,
          payloadHash,
          mode: cfg.mode,
          result: r.data ? { status: 'ok', data: safeJsonSanitize(r.data) } : undefined,
        };
      }
      if (tool.connectorDependency === 'brevo') {
        const r = await executeBrevoTool(tool.name, args, fields);
        return {
          allowed: r.ok,
          outcome: r.ok ? 'allowed' : r.notConfigured ? 'not_configured' : 'blocked',
          reason: r.reason,
          riskLevel: tool.riskLevel,
          payloadHash,
          mode: cfg.mode,
          result: r.data ? { status: 'ok', data: safeJsonSanitize(r.data) } : undefined,
        };
      }
      if (tool.connectorDependency === 'woocommerce') {
        const r = await executeWooCommerceTool(tool.name, args, fields);
        return {
          allowed: r.ok,
          outcome: r.ok ? 'allowed' : r.notConfigured ? 'not_configured' : 'blocked',
          reason: r.reason,
          riskLevel: tool.riskLevel,
          payloadHash,
          mode: cfg.mode,
          result: r.data ? { status: 'ok', data: safeJsonSanitize(r.data) } : undefined,
        };
      }
      if (tool.connectorDependency === 'paystack') {
        const r = await executePaystackTool(tool.name, args, fields);
        return {
          allowed: r.ok,
          outcome: r.ok ? 'allowed' : r.notConfigured ? 'not_configured' : 'blocked',
          reason: r.reason,
          riskLevel: tool.riskLevel,
          payloadHash,
          mode: cfg.mode,
          result: r.data ? { status: 'ok', data: safeJsonSanitize(r.data) } : undefined,
        };
      }
    }
  } catch (err) {
    return {
      allowed: false,
      outcome: 'blocked',
      reason: err instanceof Error ? err.message : 'External connector request failed.',
      riskLevel: tool.riskLevel,
      payloadHash,
      mode: cfg.mode,
    };
  }

  // 6. Core AgentOS Enterprise tools scoped strictly to the authenticated user's Firestore data
  if (tool.name === 'agentos.context.get' || tool.name === 'agentos.workspaces.list') {
    const workspaces =
      caller.ownerUid && caller.firebaseIdToken
        ? await listUserWorkspacesViaRest(caller.ownerUid, caller.firebaseIdToken)
        : [];
    const savedCreds =
      caller.ownerUid && caller.firebaseIdToken
        ? await listUserCredentialSummaries(caller.ownerUid, caller.firebaseIdToken).catch(() => [])
        : [];
    const credMap = new Map(savedCreds.map((c) => [c.providerId, c]));
    const integrations = PROVIDER_CATALOG.map((p) => {
      const s = credMap.get(p.providerId);
      return {
        providerId: p.providerId,
        providerName: p.providerName,
        configuredInFirestore: Boolean(s?.configured),
        connected: Boolean(s?.oauthConnected),
        accountLabel: s?.accountLabel || null,
      };
    });
    return {
      allowed: true,
      outcome: 'allowed',
      reason: 'Returned live authenticated user context from Firestore.',
      riskLevel: tool.riskLevel,
      payloadHash,
      mode: cfg.mode,
      result: {
        status: 'ok',
        ownerUid: caller.ownerUid,
        clientId: caller.clientId,
        scopes: caller.scopes,
        mode: cfg.mode,
        workspaces,
        integrations,
        timestamp: new Date().toISOString(),
      },
    };
  }

  return {
    allowed: false,
    outcome: 'not_configured',
    reason: `Tool "${tool.name}" is not yet wired to the per-user Firestore REST adapter.`,
    riskLevel: tool.riskLevel,
    payloadHash,
    mode: cfg.mode,
  };
}

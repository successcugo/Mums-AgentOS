import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import {
  PageHeader,
  Panel,
  EmptyState,
  MetaRow,
  RiskLabel,
  StatusText,
  statusTone,
  inputCls,
  labelCls,
  primaryBtnCls,
  secondaryBtnCls,
  dangerBtnCls,
} from '../components/UiPrimitives';
import type { EnterpriseSnapshot, EnvStatusEntry, OAuthGrantDoc, RuntimeInfo } from '../types';
import { createRecord, updateRecord, logAuditEvent } from '../lib/dataService';
import { formatFirestoreErrorMessage } from '../firebase';
import { formatTimestamp } from '../lib/hash';

export function AnalyticsView({ data }: { data: EnterpriseSnapshot }) {
  const byProject = data.projects.map((p) => ({
    name: p.name.length > 14 ? `${p.name.slice(0, 12)}…` : p.name,
    tasks: data.tasks.filter((t) => t.projectId === p.id).length,
    approvals: data.approvals.filter((a) => a.projectId === p.id).length,
    calendar: data.calendarItems.filter((c) => c.projectId === p.id).length,
  }));

  const byRisk = [1, 2, 3, 4].map((lvl) => ({
    level: `Level ${lvl}`,
    count:
      data.tasks.filter((t) => t.riskLevel === lvl).length +
      data.approvals.filter((a) => a.riskLevel === lvl).length,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        subtitle="Operational metrics derived strictly from your persisted Firestore workspaces, tasks, approvals, and schedules."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title="Activity Volume by Project" description="Tasks, approvals, and scheduled content items per brand.">
          {byProject.length === 0 ? (
            <EmptyState title="No project data yet" description="Create projects or load Demo enterprise data to inspect charts." />
          ) : (
            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={byProject} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ fontSize: 12, borderRadius: 6, border: '1px solid #e2e8f0', boxShadow: 'none' }} />
                  <Bar dataKey="tasks" name="Tasks" fill="#0f766e" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="approvals" name="Approvals" fill="#d97706" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="calendar" name="Calendar" fill="#475569" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel title="Risk Level Breakdown" description="Combined distribution across delegated tasks and approval requests.">
          <div className="h-64 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={byRisk} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="level" tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ fontSize: 12, borderRadius: 6, border: '1px solid #e2e8f0', boxShadow: 'none' }} />
                <Bar dataKey="count" name="Records" fill="#0f172a" radius={[4, 4, 0, 0]} maxBarSize={52} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>
    </div>
  );
}

export function AuditHistoryView({ data }: { data: EnterpriseSnapshot }) {
  const [outcomeFilter, setOutcomeFilter] = useState('all');

  const events = data.auditEvents.filter((e) =>
    outcomeFilter === 'all' ? true : e.outcome === outcomeFilter,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit History"
        subtitle="Append-only, PII-redacted log of agent requests, MCP evaluations, approvals, and authorization changes."
        action={
          <select
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value)}
          >
            <option value="all">All Outcomes</option>
            <option value="allowed">Allowed</option>
            <option value="demo_executed">Demo Executed</option>
            <option value="approval_required">Approval Required</option>
            <option value="blocked">Blocked</option>
            <option value="error">Error</option>
          </select>
        }
      />

      {events.length === 0 ? (
        <Panel>
          <EmptyState title="No audit events recorded" description="Actions across AgentOS projects, approvals, and /mcp calls appear here." />
        </Panel>
      ) : (
        <Panel>
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4">Action</th>
                  <th className="py-2.5 pr-4">Actor & Domain</th>
                  <th className="py-2.5 pr-4">Risk</th>
                  <th className="py-2.5 pr-4">Outcome</th>
                  <th className="py-2.5 text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {events.map((ev) => (
                  <tr key={ev.id} className="align-top">
                    <td className="py-3 pr-4 max-w-sm">
                      <p className="font-mono text-xs font-medium text-slate-900">{ev.action}</p>
                      {ev.details && <p className="text-xs text-slate-500 mt-0.5">{ev.details}</p>}
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-700 whitespace-nowrap">
                      {ev.actor} · {ev.domain}
                    </td>
                    <td className="py-3 pr-4 whitespace-nowrap">
                      <RiskLabel level={ev.riskLevel} />
                    </td>
                    <td className="py-3 pr-4 whitespace-nowrap">
                      <StatusText tone={statusTone(ev.outcome)}>{ev.outcome.replace(/_/g, ' ')}</StatusText>
                    </td>
                    <td className="py-3 text-right font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {formatTimestamp(ev.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

export function SettingsSecurityView({
  uid,
  workspaceId,
  data,
  runtime,
  envStatus,
  getIdToken,
  onReload,
}: {
  uid: string;
  workspaceId: string;
  data: EnterpriseSnapshot;
  runtime: RuntimeInfo | null;
  envStatus: EnvStatusEntry[];
  getIdToken: () => Promise<string>;
  onReload: () => Promise<void>;
}) {
  const existingCfg = data.workspaceConfigs.find((c) => c.workspaceId === workspaceId) || data.workspaceConfigs[0];
  const [healthOutput, setHealthOutput] = useState('');
  const [probing, setProbing] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [cfgMessage, setCfgMessage] = useState<string | null>(null);
  const [cfgError, setCfgError] = useState<string | null>(null);
  const [vaultItems, setVaultItems] = useState<Array<{
    providerId: string;
    configured: boolean;
    configuredFields: string[];
    oauthConnected: boolean;
    accountLabel: string | null;
    lastVerifiedAt: string | null;
  }>>([]);
  const [geminiKey, setGeminiKey] = useState('');
  const [savingVaultKey, setSavingVaultKey] = useState(false);
  const [vaultMsg, setVaultMsg] = useState<string | null>(null);

  const loadVault = async () => {
    try {
      const token = await getIdToken();
      const resp = await fetch('/api/vault/credentials', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.ok) {
        const json = (await resp.json()) as { items?: typeof vaultItems };
        setVaultItems(json.items || []);
      }
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    void loadVault();
  }, [uid]);

  const handleSaveGeminiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!geminiKey.trim()) return;
    setSavingVaultKey(true);
    setVaultMsg(null);
    setCfgError(null);
    try {
      const token = await getIdToken();
      const resp = await fetch('/api/vault/credentials/gemini', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ apiKey: geminiKey.trim() }),
      });
      if (!resp.ok) {
        const j = (await resp.json().catch(() => ({}))) as { message?: string };
        setCfgError(j.message || 'Unable to save Gemini key to Firestore.');
        return;
      }
      setGeminiKey('');
      setVaultMsg('Saved your Gemini API key encrypted to your Firestore account.');
      await loadVault();
    } finally {
      setSavingVaultKey(false);
    }
  };

  const [cfgForm, setCfgForm] = useState({
    appBaseUrl: existingCfg?.appBaseUrl || runtime?.appBaseUrl || '',
    allowedOrigins: existingCfg?.allowedOrigins || runtime?.appBaseUrl || '',
    agentosMode: (existingCfg?.agentosMode || runtime?.mode || 'demo') as 'demo' | 'live',
    oauthIssuer: existingCfg?.oauthIssuer || runtime?.oauthIssuer || '',
    mcpResourceUri: existingCfg?.mcpResourceUri || runtime?.mcpResourceUri || '',
    firebaseProjectId: existingCfg?.firebaseProjectId || '',
    woocommerceStoreUrl: existingCfg?.woocommerceStoreUrl || '',
    uptimeMonitorUrl: existingCfg?.uptimeMonitorUrl || runtime?.uptimeMonitorEndpoint || '',
  });

  useEffect(() => {
    setCfgForm({
      appBaseUrl: existingCfg?.appBaseUrl || runtime?.appBaseUrl || '',
      allowedOrigins: existingCfg?.allowedOrigins || runtime?.appBaseUrl || '',
      agentosMode: (existingCfg?.agentosMode || runtime?.mode || 'demo') as 'demo' | 'live',
      oauthIssuer: existingCfg?.oauthIssuer || runtime?.oauthIssuer || '',
      mcpResourceUri: existingCfg?.mcpResourceUri || runtime?.mcpResourceUri || '',
      firebaseProjectId: existingCfg?.firebaseProjectId || '',
      woocommerceStoreUrl: existingCfg?.woocommerceStoreUrl || '',
      uptimeMonitorUrl: existingCfg?.uptimeMonitorUrl || runtime?.uptimeMonitorEndpoint || '',
    });
  }, [existingCfg?.id, existingCfg?.appBaseUrl, existingCfg?.allowedOrigins, existingCfg?.agentosMode, existingCfg?.oauthIssuer, existingCfg?.mcpResourceUri, existingCfg?.firebaseProjectId, existingCfg?.woocommerceStoreUrl, existingCfg?.uptimeMonitorUrl, runtime?.appBaseUrl, runtime?.mode, runtime?.oauthIssuer, runtime?.mcpResourceUri, runtime?.uptimeMonitorEndpoint]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId) return;
    setSavingCfg(true);
    setCfgMessage(null);
    setCfgError(null);
    try {
      const payload = {
        appBaseUrl: cfgForm.appBaseUrl.trim().slice(0, 400),
        allowedOrigins: cfgForm.allowedOrigins.trim().slice(0, 600),
        agentosMode: cfgForm.agentosMode,
        oauthIssuer: cfgForm.oauthIssuer.trim().slice(0, 400),
        mcpResourceUri: cfgForm.mcpResourceUri.trim().slice(0, 400),
        firebaseProjectId: cfgForm.firebaseProjectId.trim().slice(0, 128),
        woocommerceStoreUrl: cfgForm.woocommerceStoreUrl.trim().slice(0, 400),
        uptimeMonitorUrl: cfgForm.uptimeMonitorUrl.trim().slice(0, 400),
      };
      if (existingCfg) {
        await updateRecord('workspaceConfigs', existingCfg.id, payload);
      } else {
        await createRecord('workspaceConfigs', `cfg-${workspaceId.slice(0, 40)}`, {
          ownerId: uid,
          workspaceId,
          ...payload,
        });
      }
      await logAuditEvent({
        ownerId: uid,
        workspaceId,
        actor: 'Owner',
        action: 'workspace_config.save',
        domain: 'Settings',
        riskLevel: 2,
        outcome: 'allowed',
        details: 'Saved non-secret deployment and endpoint configuration to Firestore.',
      });
      setCfgMessage('Saved non-secret workspace settings to Firestore.');
      await onReload();
    } catch (err) {
      setCfgError(formatFirestoreErrorMessage(err));
    } finally {
      setSavingCfg(false);
    }
  };

  const geminiVaultItem = vaultItems.find((i) => i.providerId === 'gemini');
  const encryptionEnvReady = envStatus.find((e) => e.key === 'OAUTH_ENCRYPTION_KEY')?.configured ?? Boolean(runtime?.encryptionKeyConfigured);

  const probeHealth = async (path: '/health/live' | '/health/ready') => {
    setProbing(true);
    try {
      const resp = await fetch(path);
      const json = await resp.json();
      setHealthOutput(`GET ${path} → HTTP ${resp.status}\n${JSON.stringify(json, null, 2)}`);
    } catch {
      setHealthOutput(`Failed to reach ${path}`);
    } finally {
      setProbing(false);
    }
  };

  const revokeGrant = async (grant: OAuthGrantDoc) => {
    setCfgError(null);
    try {
      await updateRecord('oauthGrants', grant.id, { status: 'revoked' });
      await logAuditEvent({
        ownerId: uid,
        workspaceId,
        actor: 'Owner',
        action: 'oauth_grant.revoke',
        domain: 'OAuth Security',
        riskLevel: 3,
        outcome: 'allowed',
        details: `Revoked inbound grant for client "${grant.clientName}".`,
      });
      await onReload();
    } catch (err) {
      setCfgError(formatFirestoreErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & Security"
        subtitle="Editable non-secret workspace configuration saved in Firestore, server-side secret readiness, OAuth Access Manager, and Render/UptimeRobot verification."
      />

      {/* Editable Non-Secret Workspace Config in Firestore */}
      <Panel
        title="Workspace Configuration (Saved in Firestore)"
        description="Edit and persist non-secret URLs, issuer URIs, project IDs, and mode settings directly from the dashboard. Secret keys are never accepted or stored here."
      >
        <form onSubmit={handleSaveConfig} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>App Base URL (APP_BASE_URL)</label>
              <input
                className={inputCls}
                value={cfgForm.appBaseUrl}
                onChange={(e) => setCfgForm({ ...cfgForm, appBaseUrl: e.target.value })}
                placeholder="https://YOUR-AGENTOS-DOMAIN.onrender.com"
                maxLength={400}
              />
            </div>
            <div>
              <label className={labelCls}>Allowed Origins (ALLOWED_ORIGINS)</label>
              <input
                className={inputCls}
                value={cfgForm.allowedOrigins}
                onChange={(e) => setCfgForm({ ...cfgForm, allowedOrigins: e.target.value })}
                placeholder="https://YOUR-AGENTOS-DOMAIN.onrender.com"
                maxLength={600}
              />
            </div>
            <div>
              <label className={labelCls}>OAuth Issuer (AGENTOS_OAUTH_ISSUER)</label>
              <input
                className={inputCls}
                value={cfgForm.oauthIssuer}
                onChange={(e) => setCfgForm({ ...cfgForm, oauthIssuer: e.target.value })}
                placeholder="https://YOUR-AGENTOS-DOMAIN.onrender.com"
                maxLength={400}
              />
            </div>
            <div>
              <label className={labelCls}>MCP Resource URI (AGENTOS_MCP_RESOURCE_URI)</label>
              <input
                className={inputCls}
                value={cfgForm.mcpResourceUri}
                onChange={(e) => setCfgForm({ ...cfgForm, mcpResourceUri: e.target.value })}
                placeholder="https://YOUR-AGENTOS-DOMAIN.onrender.com/mcp"
                maxLength={400}
              />
            </div>
            <div>
              <label className={labelCls}>Firebase Project ID (FIREBASE_PROJECT_ID)</label>
              <input
                className={inputCls}
                value={cfgForm.firebaseProjectId}
                onChange={(e) => setCfgForm({ ...cfgForm, firebaseProjectId: e.target.value })}
                placeholder="your-firebase-project-id"
                maxLength={128}
              />
            </div>
            <div>
              <label className={labelCls}>WooCommerce Store URL (WOOCOMMERCE_STORE_URL)</label>
              <input
                className={inputCls}
                value={cfgForm.woocommerceStoreUrl}
                onChange={(e) => setCfgForm({ ...cfgForm, woocommerceStoreUrl: e.target.value })}
                placeholder="https://store.example.com"
                maxLength={400}
              />
            </div>
            <div>
              <label className={labelCls}>UptimeRobot Monitor URL</label>
              <input
                className={inputCls}
                value={cfgForm.uptimeMonitorUrl}
                onChange={(e) => setCfgForm({ ...cfgForm, uptimeMonitorUrl: e.target.value })}
                placeholder="https://YOUR-AGENTOS-DOMAIN.onrender.com/health/live"
                maxLength={400}
              />
            </div>
            <div>
              <label className={labelCls}>Operating Mode Preference</label>
              <select
                className={inputCls}
                value={cfgForm.agentosMode}
                onChange={(e) => setCfgForm({ ...cfgForm, agentosMode: e.target.value as 'demo' | 'live' })}
              >
                <option value="demo">Demo (Safe Sandbox)</option>
                <option value="live">Live (Requires Verified Server Secrets)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <p className={`text-xs ${cfgError ? 'text-red-700' : 'text-slate-600'}`}>
              {cfgError || cfgMessage || (workspaceId ? 'Stored strictly under your owner ID in Firestore.' : 'Workspace is initializing…')}
            </p>
            <button type="submit" disabled={!workspaceId || savingCfg} className={primaryBtnCls}>
              {savingCfg ? 'Saving…' : 'Save Settings to Firestore'}
            </button>
          </div>
        </form>
      </Panel>

      {/* Multi-User Encrypted Credentials Vault (Firestore) */}
      <Panel
        title="My Encrypted Credentials Vault (Firestore)"
        description="Every Firebase user has their own isolated, AES-256-GCM encrypted credential store in Firestore (users/{uid}/credentials). All OAuth Client IDs, Secrets, API keys, and connected tokens live here — no per-provider Render env vars required."
      >
        <div className="mb-4 p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 leading-relaxed flex flex-wrap items-center justify-between gap-2">
          <span>
            Only <span className="font-mono font-semibold">OAUTH_ENCRYPTION_KEY</span> stays in Render Environment (auto-generated by <span className="font-mono">render.yaml</span>) to encrypt everyone&apos;s stored Firestore secrets at rest and sign OAuth 2.1 tokens across restarts.
          </span>
          <StatusText tone={encryptionEnvReady ? 'good' : 'warn'}>
            {encryptionEnvReady ? 'Encryption key active' : 'Ephemeral dev key'}
          </StatusText>
        </div>

        <form onSubmit={handleSaveGeminiKey} className="mb-5 p-4 border border-slate-200 rounded-md bg-white flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1 min-w-0">
            <label className={labelCls}>
              Optional Gemini API Key {geminiVaultItem?.configured ? '(saved & encrypted in your Firestore account)' : '(per-user, encrypted)'}
            </label>
            <input
              type="password"
              autoComplete="off"
              className={inputCls}
              placeholder="AIza... (leave blank to keep existing)"
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
            />
          </div>
          <button type="submit" disabled={savingVaultKey || !geminiKey.trim()} className={primaryBtnCls}>
            {savingVaultKey ? 'Saving…' : 'Save to Firestore'}
          </button>
        </form>
        {vaultMsg && <p className="text-xs text-teal-800 mb-3">{vaultMsg}</p>}

        {vaultItems.length === 0 ? (
          <p className="text-sm text-slate-500">
            No provider credentials saved yet for your account. Open <strong>Integrations</strong> to add your own OAuth apps and API keys.
          </p>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2 pr-4">Provider</th>
                  <th className="py-2 pr-4">Saved Fields (Encrypted)</th>
                  <th className="py-2 pr-4">Account</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {vaultItems.map((item) => (
                  <tr key={item.providerId} className="align-top">
                    <td className="py-2.5 pr-4 font-mono text-xs font-medium text-slate-900">{item.providerId}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">{item.configuredFields.join(', ') || '—'}</td>
                    <td className="py-2.5 pr-4 text-xs text-slate-700">{item.accountLabel || '—'}</td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <StatusText tone={item.oauthConnected || item.configured ? 'good' : 'neutral'}>
                        {item.oauthConnected ? 'Connected' : item.configured ? 'Saved' : 'Empty'}
                      </StatusText>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* OAuth Access Manager */}
      <Panel
        title="OAuth Access Manager (Inbound Agent Grants)"
        description="External AI agent clients authorized to call /mcp. Tokens are never displayed in full."
      >
        {data.oauthGrants.length === 0 ? (
          <p className="text-sm text-slate-500">No external agent grants recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-200 -my-2">
            {data.oauthGrants.map((g) => (
              <div key={g.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-slate-900">{g.clientName}</p>
                    <StatusText tone={statusTone(g.status)}>{g.status}</StatusText>
                  </div>
                  <MetaRow
                    items={[
                      g.clientId,
                      g.mode === 'demo' ? 'Demo Grant' : 'Live Grant',
                      `${(g.scopes || []).length} scopes`,
                      g.expiresAt ? `Expires ${formatTimestamp(g.expiresAt)}` : null,
                    ]}
                  />
                  <p className="mt-1 font-mono text-xs text-slate-500 break-words">
                    {(g.scopes || []).join(' · ')}
                  </p>
                </div>
                {g.status === 'active' && (
                  <button type="button" onClick={() => revokeGrant(g)} className={dangerBtnCls}>
                    Revoke Access
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>

      {/* Three-Layer Identity Architecture */}
      <Panel title="Three-Layer Identity & Authorization Model" description="These security layers are strictly separated and never merged into one token.">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
          <div>
            <p className="font-semibold text-slate-900">1. Firebase Authentication</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Identifies the human operating the AgentOS dashboard. Protected by strict Firestore Security Rules scoped to your UID.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900">2. External Service OAuth</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Authorizes AgentOS to access WordPress, YouTube, Google Workspace, GitHub, Notion, or Slack on your behalf. Tokens are encrypted with AES-256-GCM server-side.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900">3. AgentOS Inbound OAuth</p>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              Issues short-lived audience-bound tokens authorizing external AI agents to call <span className="font-mono">/mcp</span> with least-privilege scopes and project isolation.
            </p>
          </div>
        </div>
      </Panel>

      {/* Render & UptimeRobot */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title="Render Free Tier & UptimeRobot Probe" description="Monitor /health/live on a 5-minute interval. UptimeRobot does not replace always-on paid hosting or durable schedulers.">
          <dl className="space-y-2.5 text-xs mb-4">
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Hosting target</dt>
              <dd className="text-slate-900 font-medium">One Render Free Web Service</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Liveness endpoint</dt>
              <dd className="font-mono text-slate-800">/health/live</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Readiness endpoint</dt>
              <dd className="font-mono text-slate-800">/health/ready</dd>
            </div>
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
              <dt className="text-slate-500">Encryption key</dt>
              <dd className="text-slate-800">{runtime?.encryptionKeyConfigured ? 'Configured via env' : 'Ephemeral demo key'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Asset storage</dt>
              <dd className="text-slate-800">External URLs (no paid Storage required)</dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2 mb-3">
            <button type="button" disabled={probing} onClick={() => probeHealth('/health/live')} className={primaryBtnCls}>
              Test /health/live
            </button>
            <button type="button" disabled={probing} onClick={() => probeHealth('/health/ready')} className={secondaryBtnCls}>
              Test /health/ready
            </button>
          </div>
          {healthOutput && (
            <pre className="bg-slate-900 text-slate-100 rounded-md p-3 text-xs font-mono overflow-x-auto">
              {healthOutput}
            </pre>
          )}
        </Panel>

        <Panel title="OAuth & Discovery Endpoints" description="Standards-compliant endpoints served from this single deployment.">
          <div className="space-y-3 text-xs">
            {[
              { label: 'MCP Streamable HTTP', path: '/mcp' },
              { label: 'RFC 9728 Protected Resource Metadata', path: '/.well-known/oauth-protected-resource' },
              { label: 'RFC 8414 Authorization Server Metadata', path: '/.well-known/oauth-authorization-server' },
              { label: 'A2A Agent Capability Card', path: '/.well-known/agent.json' },
            ].map((ep) => (
              <div key={ep.path} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2.5 last:border-b-0 last:pb-0">
                <div>
                  <p className="font-medium text-slate-800">{ep.label}</p>
                  <p className="font-mono text-slate-500 mt-0.5">{ep.path}</p>
                </div>
                <a href={ep.path} target="_blank" rel="noreferrer" className="text-teal-700 font-medium hover:underline whitespace-nowrap shrink-0">
                  Open
                </a>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

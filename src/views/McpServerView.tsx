import React, { useEffect, useMemo, useState } from 'react';
import {
  PageHeader,
  Panel,
  MetaRow,
  RiskLabel,
  StatusText,
  inputCls,
  labelCls,
  primaryBtnCls,
  secondaryBtnCls,
} from '../components/UiPrimitives';
import type { EnterpriseSnapshot, RuntimeInfo, ToolRegistryEntry } from '../types';
import { logAuditEvent } from '../lib/dataService';

interface RegisteredClientSummary {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: string;
  createdAt: string;
}

export function McpServerView({
  uid,
  workspaceId,
  data,
  runtime,
  tools,
  scopes,
  onReload,
}: {
  uid: string;
  workspaceId: string;
  data: EnterpriseSnapshot;
  runtime: RuntimeInfo | null;
  tools: ToolRegistryEntry[];
  scopes: string[];
  onReload: () => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState('all');
  const [bearerToken, setBearerToken] = useState('');
  const [selectedTool, setSelectedTool] = useState(tools[0]?.name || 'agentos.context.get');
  const [selectedProjectId, setSelectedProjectId] = useState(data.projects[0]?.id || '');
  const [rpcOutput, setRpcOutput] = useState<string>('');
  const [testing, setTesting] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [registeredClients, setRegisteredClients] = useState<RegisteredClientSummary[]>([]);

  const mcpUrl = runtime?.mcpResourceUri || `${window.location.origin}/mcp`;
  const issuerUrl = runtime?.oauthIssuer || window.location.origin;

  useEffect(() => {
    if (!selectedTool && tools[0]?.name) {
      setSelectedTool(tools[0].name);
    }
  }, [tools, selectedTool]);

  useEffect(() => {
    if (!selectedProjectId && data.projects[0]?.id) {
      setSelectedProjectId(data.projects[0].id);
    }
  }, [data.projects, selectedProjectId]);

  const loadClients = async () => {
    try {
      const resp = await fetch('/api/oauth/clients');
      if (resp.ok) {
        const json = (await resp.json()) as { clients?: RegisteredClientSummary[] };
        setRegisteredClients(json.clients || []);
      }
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    loadClients();
  }, []);

  const copyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedUrl(key);
      window.setTimeout(() => setCopiedUrl(null), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const domains = useMemo(
    () => ['all', ...Array.from(new Set(tools.map((t) => t.domain)))],
    [tools],
  );

  const filteredTools = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tools.filter((t) => {
      if (domainFilter !== 'all' && t.domain !== domainFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.domain.toLowerCase().includes(q)
      );
    });
  }, [tools, search, domainFilter]);

  const handleRevokeToken = async () => {
    if (!bearerToken.trim()) return;
    setTesting(true);
    try {
      const resp = await fetch('/api/oauth/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: bearerToken.trim() }),
      });
      const json = await resp.json();
      setRpcOutput(JSON.stringify({ action: 'revoke', ...json }, null, 2));
      setBearerToken('');
    } finally {
      setTesting(false);
    }
  };

  const handleRunRpc = async (method: 'initialize' | 'tools/list' | 'tools/call') => {
    setTesting(true);
    try {
      const payload =
        method === 'initialize'
          ? { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }
          : method === 'tools/list'
            ? { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }
            : {
                jsonrpc: '2.0',
                id: 3,
                method: 'tools/call',
                params: {
                  name: selectedTool,
                  arguments: selectedProjectId ? { projectId: selectedProjectId } : {},
                },
              };

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (bearerToken.trim()) headers['Authorization'] = `Bearer ${bearerToken.trim()}`;

      const resp = await fetch('/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const json = await resp.json();
      setRpcOutput(JSON.stringify({ httpStatus: resp.status, ...json }, null, 2));

      if (method === 'tools/call' && workspaceId) {
        const outcomeRaw = json?.result?.structuredContent?.outcome;
        await logAuditEvent({
          ownerId: uid,
          workspaceId,
          projectId: selectedProjectId || undefined,
          actor: 'dashboard.mcp.tester',
          action: selectedTool,
          domain: 'MCP Server',
          riskLevel: (json?.result?.structuredContent?.riskLevel || 1) as 1 | 2 | 3 | 4,
          outcome:
            outcomeRaw === 'approval_required'
              ? 'approval_required'
              : outcomeRaw === 'allowed'
                ? 'allowed'
                : 'blocked',
          details: `Live /mcp JSON-RPC test (HTTP ${resp.status}).`,
        });
        await onReload();
      }
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="MCP Server"
        subtitle="Production OAuth 2.1-protected Streamable HTTP MCP endpoint for ChatGPT, Claude, Gemini, and automation clients."
        action={
          <div className="flex gap-2">
            <a href="/.well-known/oauth-protected-resource" target="_blank" rel="noreferrer" className={secondaryBtnCls}>
              RFC 9728
            </a>
            <a href="/.well-known/oauth-authorization-server" target="_blank" rel="noreferrer" className={secondaryBtnCls}>
              RFC 8414
            </a>
          </div>
        }
      />

      {/* Server Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Canonical MCP Endpoint</p>
          <p className="mt-1 font-mono text-xs text-slate-900 break-all">{mcpUrl}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">OAuth 2.1 Issuer</p>
          <p className="mt-1 font-mono text-xs text-slate-900 break-all">{issuerUrl}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Registered Tools</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">{tools.length} tools · {scopes.length} scopes</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Dynamic OAuth Clients</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
            {registeredClients.length} registered
          </p>
        </div>
      </div>

      {/* ChatGPT / Claude / Gemini OAuth 2.1 Connector Setup */}
      <Panel
        title="Connect ChatGPT, Claude & Gemini via OAuth 2.1"
        description="AgentOS implements RFC 9728 Protected Resource Metadata, RFC 8414 Authorization Server Metadata, RFC 7591 Dynamic Client Registration, and PKCE S256 with Firebase owner sign-in consent."
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-3 text-xs">
            {[
              { label: 'MCP Server URL (paste into ChatGPT / Claude / Gemini)', value: mcpUrl, key: 'mcp' },
              { label: 'Dynamic Client Registration (RFC 7591)', value: `${issuerUrl}/api/oauth/register`, key: 'reg' },
              { label: 'Authorization Endpoint (PKCE S256)', value: `${issuerUrl}/oauth/authorize`, key: 'auth' },
              { label: 'Token Endpoint (code + refresh rotation)', value: `${issuerUrl}/api/oauth/token`, key: 'tok' },
              { label: 'Protected Resource Metadata (RFC 9728)', value: `${issuerUrl}/.well-known/oauth-protected-resource`, key: 'prm' },
              { label: 'Authorization Server Metadata (RFC 8414)', value: `${issuerUrl}/.well-known/oauth-authorization-server`, key: 'asm' },
            ].map((row) => (
              <div key={row.key} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-md">
                <div className="min-w-0">
                  <p className="text-slate-500 font-medium">{row.label}</p>
                  <p className="font-mono text-slate-900 break-all mt-0.5">{row.value}</p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(row.value, row.key)}
                  className={`${secondaryBtnCls} shrink-0`}
                >
                  {copiedUrl === row.key ? 'Copied' : 'Copy'}
                </button>
              </div>
            ))}
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2 text-xs text-slate-700">
              <p className="font-semibold text-slate-900">ChatGPT Web App Connector Steps</p>
              <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                <li>Open ChatGPT → Settings → Connectors → Create custom MCP server.</li>
                <li>Paste the <strong>MCP Server URL</strong> above and choose <strong>OAuth</strong> authentication.</li>
                <li>ChatGPT auto-discovers AgentOS metadata and registers dynamically via <span className="font-mono">/api/oauth/register</span>.</li>
                <li>Sign in on the AgentOS consent screen using your verified Firebase email &amp; password and select the scopes to grant.</li>
                <li>Once authorized, ChatGPT receives a signed 1-hour access token + rotating 30-day refresh token.</li>
              </ol>
            </div>

            <div className="border border-slate-200 rounded-md p-3.5">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-slate-800">Registered OAuth Clients</p>
                <button type="button" onClick={loadClients} className="text-xs text-teal-700 hover:underline">
                  Refresh
                </button>
              </div>
              {registeredClients.length === 0 ? (
                <p className="text-xs text-slate-500">No external AI clients have registered yet.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {registeredClients.map((c) => (
                    <li key={c.clientId} className="p-2 bg-slate-50 rounded border border-slate-100">
                      <p className="font-medium text-slate-900">{c.clientName}</p>
                      <p className="font-mono text-slate-500 truncate">{c.clientId}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </Panel>

      {/* Interactive Live /mcp Inspector */}
      <Panel
        title="Live /mcp Endpoint Tester"
        description="Run real JSON-RPC 2.0 requests against POST /mcp. Public initialize and tools/list work without a token; tools/call requires a real OAuth 2.1 Bearer token."
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <div>
              <label className={labelCls}>OAuth 2.1 Bearer Token (optional, memory only)</label>
              <input
                type="password"
                autoComplete="off"
                className={inputCls}
                placeholder="Paste agos_... access token to test tools/call"
                value={bearerToken}
                onChange={(e) => setBearerToken(e.target.value)}
              />
            </div>
            <div>
              <label className={labelCls}>Target Project ID (optional)</label>
              <select className={inputCls} value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)}>
                <option value="">No project filter</option>
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Tool to Execute via tools/call</label>
              <select className={inputCls} value={selectedTool} onChange={(e) => setSelectedTool(e.target.value)}>
                {tools.map((t) => (
                  <option key={t.name} value={t.name}>{t.name} (L{t.riskLevel})</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => handleRunRpc('initialize')} disabled={testing} className={secondaryBtnCls}>
                initialize
              </button>
              <button type="button" onClick={() => handleRunRpc('tools/list')} disabled={testing} className={secondaryBtnCls}>
                tools/list
              </button>
              <button type="button" onClick={() => handleRunRpc('tools/call')} disabled={testing} className={primaryBtnCls}>
                tools/call
              </button>
              <button type="button" onClick={handleRevokeToken} disabled={!bearerToken.trim() || testing} className={secondaryBtnCls}>
                Revoke Token
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-medium text-slate-700">JSON-RPC 2.0 Response</span>
              <StatusText tone={bearerToken.trim() ? 'good' : 'neutral'}>
                {bearerToken.trim() ? 'Bearer token provided' : 'Unauthenticated probe'}
              </StatusText>
            </div>
            <pre className="flex-1 min-h-[240px] max-h-[340px] overflow-auto bg-slate-900 text-slate-100 rounded-md p-4 text-xs font-mono leading-relaxed">
              {rpcOutput || 'Click "initialize" or "tools/list" to probe the live /mcp endpoint, or paste an OAuth 2.1 access token to run "tools/call".'}
            </pre>
          </div>
        </div>
      </Panel>

      {/* Central Tool Registry */}
      <Panel
        title="Central AgentOS Tool Registry"
        description="Structured agentos.domain.action manifest filtered by risk level, OAuth scopes, and connector dependencies."
        action={
          <div className="flex items-center gap-2">
            <input
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-44 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              placeholder="Search tools…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              value={domainFilter}
              onChange={(e) => setDomainFilter(e.target.value)}
            >
              {domains.map((d) => (
                <option key={d} value={d}>{d === 'all' ? 'All Domains' : d}</option>
              ))}
            </select>
          </div>
        }
      >
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 pr-4">Tool Name</th>
                <th className="py-2.5 pr-4">Domain</th>
                <th className="py-2.5 pr-4">Required Scopes</th>
                <th className="py-2.5 pr-4">Risk Policy</th>
                <th className="py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredTools.map((t) => (
                <tr key={t.name} className="align-top">
                  <td className="py-3 pr-4 max-w-sm">
                    <p className="font-mono text-xs font-medium text-slate-900">{t.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{t.description}</p>
                    <MetaRow items={[`v${t.version}`, t.idempotent ? 'Idempotent' : 'Non-idempotent', t.connectorDependency ? `Requires ${t.connectorDependency}` : 'Core AgentOS']} />
                  </td>
                  <td className="py-3 pr-4 text-xs text-slate-700 whitespace-nowrap">{t.domain}</td>
                  <td className="py-3 pr-4 font-mono text-xs text-slate-600">{t.requiredScopes.join(', ')}</td>
                  <td className="py-3 pr-4 whitespace-nowrap"><RiskLabel level={t.riskLevel} /></td>
                  <td className="py-3 text-right whitespace-nowrap">
                    <StatusText tone={t.implementationStatus === 'live' ? 'good' : t.implementationStatus === 'planned' ? 'neutral' : 'warn'}>
                      {t.implementationStatus === 'live' ? 'Live' : t.implementationStatus === 'planned' ? 'Requires Admin SDK' : 'Demo'}
                    </StatusText>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

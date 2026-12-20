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
  const [demoToken, setDemoToken] = useState('');
  const [selectedTool, setSelectedTool] = useState(tools[0]?.name || 'agentos.context.get');
  const [selectedProjectId, setSelectedProjectId] = useState(data.projects[0]?.id || '');
  const [grantedScopes, setGrantedScopes] = useState<string[]>([
    'context:read',
    'projects:read',
    'specs:read',
    'content:write',
    'wordpress:publish:request',
  ]);
  const [rpcOutput, setRpcOutput] = useState<string>('');
  const [testing, setTesting] = useState(false);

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

  const handleMintDemoToken = async () => {
    setTesting(true);
    try {
      const resp = await fetch('/api/oauth/demo-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: 'sandbox.inspector.client',
          scopes: grantedScopes,
          projectIds: selectedProjectId ? [selectedProjectId] : [],
        }),
      });
      const json = await resp.json();
      if (json.access_token) {
        setDemoToken(json.access_token);
        setRpcOutput(JSON.stringify({ minted: true, mode: 'demo', expires_in: json.expires_in, scope: json.scope }, null, 2));
      } else {
        setRpcOutput(JSON.stringify(json, null, 2));
      }
    } finally {
      setTesting(false);
    }
  };

  const handleRevokeToken = async () => {
    if (!demoToken) return;
    setTesting(true);
    try {
      const resp = await fetch('/api/oauth/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: demoToken }),
      });
      const json = await resp.json();
      setRpcOutput(JSON.stringify({ action: 'revoke', ...json }, null, 2));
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
      if (demoToken) headers['Authorization'] = `Bearer ${demoToken}`;

      const resp = await fetch('/mcp', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const json = await resp.json();
      setRpcOutput(JSON.stringify(json, null, 2));

      if (method === 'tools/call' && workspaceId) {
        const outcomeRaw = json?.result?.structuredContent?.outcome;
        await logAuditEvent({
          ownerId: uid,
          workspaceId,
          projectId: selectedProjectId || undefined,
          actor: 'sandbox.inspector.client',
          action: selectedTool,
          domain: 'MCP Server',
          riskLevel: (json?.result?.structuredContent?.riskLevel || 1) as 1 | 2 | 3 | 4,
          outcome:
            outcomeRaw === 'approval_required'
              ? 'approval_required'
              : outcomeRaw === 'demo_executed'
                ? 'demo_executed'
                : 'blocked',
          details: `Live /mcp JSON-RPC test (${resp.status}).`,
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
        subtitle="Inbound Streamable HTTP MCP endpoint exposing AgentOS enterprise tools behind audience-bound OAuth 2.1 tokens and the central policy engine."
        action={
          <a href="/.well-known/oauth-protected-resource" target="_blank" rel="noreferrer" className={secondaryBtnCls}>
            RFC 9728 Metadata
          </a>
        }
      />

      {/* Server Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Canonical Endpoint</p>
          <p className="mt-1 font-mono text-xs text-slate-900 break-all">{runtime?.mcpResourceUri || '/mcp'}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Pinned Protocol Version</p>
          <p className="mt-1 font-mono text-sm font-semibold text-slate-900">{runtime?.mcpProtocolVersion || '2025-03-26'}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Registered Tools</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">{tools.length} tools · {scopes.length} scopes</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Active Agent Grants</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900">
            {data.oauthGrants.filter((g) => g.status === 'active').length} active
          </p>
        </div>
      </div>

      {/* Interactive Live /mcp Sandbox Console */}
      <Panel
        title="Interactive /mcp Protocol & Policy Tester (Demo Sandbox)"
        description="Mint a short-lived audience-bound Demo Bearer token, test initialize / tools/list / tools/call directly against POST /mcp, and verify scope blocking, project isolation, and Level 3 approval gates."
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <div>
              <label className={labelCls}>Target Project Scope</label>
              <select className={inputCls} value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)}>
                <option value="">No project restriction</option>
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Token Scopes ({grantedScopes.length} selected)</label>
              <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-md p-2.5 grid grid-cols-2 gap-1.5">
                {['context:read', 'projects:read', 'specs:read', 'content:write', 'wordpress:draft', 'wordpress:publish:request', 'youtube:analytics', 'commerce:read', 'payments:refund:request'].map((sc) => (
                  <label key={sc} className="flex items-center gap-1.5 text-xs font-mono text-slate-700">
                    <input
                      type="checkbox"
                      checked={grantedScopes.includes(sc)}
                      onChange={() =>
                        setGrantedScopes((prev) =>
                          prev.includes(sc) ? prev.filter((x) => x !== sc) : [...prev, sc],
                        )
                      }
                    />
                    <span className="truncate">{sc}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={handleMintDemoToken} disabled={testing} className={primaryBtnCls}>
                Mint Demo Token
              </button>
              <button type="button" onClick={handleRevokeToken} disabled={!demoToken || testing} className={secondaryBtnCls}>
                Revoke Token
              </button>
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
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-medium text-slate-700">JSON-RPC 2.0 Response</span>
              <StatusText tone={demoToken ? 'good' : 'neutral'}>
                {demoToken ? 'Demo Bearer token loaded in memory' : 'Unauthenticated request'}
              </StatusText>
            </div>
            <pre className="flex-1 min-h-[260px] max-h-[360px] overflow-auto bg-slate-900 text-slate-100 rounded-md p-4 text-xs font-mono leading-relaxed">
              {rpcOutput || 'Click "initialize", "tools/list", or mint a Demo token and run "tools/call" to inspect live /mcp responses.'}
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
                    <StatusText tone={t.implementationStatus === 'live' ? 'good' : 'warn'}>
                      {t.implementationStatus === 'demo' ? 'Demo' : t.implementationStatus}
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

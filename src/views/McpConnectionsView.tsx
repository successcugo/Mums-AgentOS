import React, { useState } from 'react';
import {
  PageHeader,
  Panel,
  EmptyState,
  MetaRow,
  StatusText,
  Modal,
  statusTone,
  inputCls,
  labelCls,
  primaryBtnCls,
  secondaryBtnCls,
  dangerBtnCls,
} from '../components/UiPrimitives';
import { CONNECTION_STATUS_LABELS, type EnterpriseSnapshot, type McpServerDoc } from '../types';
import { createRecord, updateRecord, deleteRecord, logAuditEvent } from '../lib/dataService';
import { makeId, formatTimestamp } from '../lib/hash';

export function McpConnectionsView({
  uid,
  workspaceId,
  data,
  onReload,
}: {
  uid: string;
  workspaceId: string;
  data: EnterpriseSnapshot;
  onReload: () => Promise<void>;
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [endpointUrl, setEndpointUrl] = useState('');
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('');
  const [authType, setAuthType] = useState<McpServerDoc['authType']>('oauth2_pkce');
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<{
    valid: boolean;
    reason?: string;
    securityCheck?: string;
    discovery?: { found?: boolean; note?: string; authorizationServers?: string[]; scopesSupported?: string[] } | null;
  } | null>(null);

  const handleValidate = async () => {
    setValidating(true);
    setValidationResult(null);
    try {
      const resp = await fetch('/api/mcp-client/validate-endpoint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpointUrl, probeMetadata: true }),
      });
      const json = await resp.json();
      setValidationResult(json);
    } catch {
      setValidationResult({ valid: false, reason: 'Could not reach validation endpoint.' });
    } finally {
      setValidating(false);
    }
  };

  const handleAddServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !endpointUrl.trim() || !workspaceId) return;
    const id = makeId('mcp');
    await createRecord('mcpServers', id, {
      ownerId: uid,
      workspaceId,
      name: name.trim().slice(0, 120),
      provider: provider.trim().slice(0, 80) || 'Custom Remote MCP',
      endpointUrl: endpointUrl.trim().slice(0, 400),
      authType,
      status: 'not_configured',
      discoveredTools: [
        { name: 'remote.sample_read', description: 'Discovered metadata placeholder until OAuth is authorized.', riskLevel: 1 },
      ],
      enabledTools: [],
      grantedScopes: validationResult?.discovery?.scopesSupported?.slice(0, 10) || [],
    });
    await logAuditEvent({
      ownerId: uid,
      workspaceId,
      actor: 'Owner',
      action: 'mcp_client.register',
      domain: 'MCP Client',
      riskLevel: 2,
      outcome: 'allowed',
      details: `Registered outbound MCP server "${name.trim()}".`,
    });
    setName('');
    setProvider('');
    setEndpointUrl('');
    setValidationResult(null);
    setShowAdd(false);
    await onReload();
  };

  const toggleTool = async (srv: McpServerDoc, toolName: string) => {
    const current = srv.enabledTools || [];
    const next = current.includes(toolName)
      ? current.filter((t) => t !== toolName)
      : [...current, toolName];
    await updateRecord('mcpServers', srv.id, { enabledTools: next });
    await onReload();
  };

  const handleDisconnect = async (srv: McpServerDoc) => {
    await updateRecord('mcpServers', srv.id, { status: 'revoked', enabledTools: [] });
    await logAuditEvent({
      ownerId: uid,
      workspaceId,
      actor: 'Owner',
      action: 'mcp_client.revoke',
      domain: 'MCP Client',
      riskLevel: 3,
      outcome: 'allowed',
      details: `Revoked outbound MCP server "${srv.name}" and disabled all remote tools.`,
    });
    await onReload();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="MCP Connections"
        subtitle="Connect AgentOS to external remote MCP servers, guard against SSRF and unsafe redirects, and approve each discovered tool individually."
        action={
          <button type="button" disabled={!workspaceId} onClick={() => setShowAdd(true)} className={primaryBtnCls}>
            Add Remote MCP Server
          </button>
        }
      />

      {data.mcpServers.length === 0 ? (
        <Panel>
          <EmptyState
            title="No outbound MCP servers connected"
            description="Add a compliant remote MCP endpoint to validate its URL, discover metadata, and approve individual tools."
            actionLabel={workspaceId ? 'Add Remote MCP Server' : undefined}
            onAction={() => setShowAdd(true)}
          />
        </Panel>
      ) : (
        <div className="space-y-4">
          {data.mcpServers.map((srv) => (
            <Panel
              key={srv.id}
              title={srv.name}
              description={srv.endpointUrl}
              action={
                <div className="flex items-center gap-3">
                  <StatusText tone={statusTone(srv.status)}>
                    {CONNECTION_STATUS_LABELS[srv.status] || srv.status}
                  </StatusText>
                  {srv.status !== 'revoked' ? (
                    <button type="button" onClick={() => handleDisconnect(srv)} className={dangerBtnCls}>
                      Revoke
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteRecord('mcpServers', srv.id);
                        await onReload();
                      }}
                      className={secondaryBtnCls}
                    >
                      Remove
                    </button>
                  )}
                </div>
              }
            >
              <MetaRow
                items={[
                  srv.provider || 'Remote MCP',
                  `Auth: ${srv.authType}`,
                  `${(srv.enabledTools || []).length} / ${(srv.discoveredTools || []).length} tools enabled`,
                  srv.lastTestedAt ? `Last check ${formatTimestamp(srv.lastTestedAt)}` : 'Not tested yet',
                ]}
              />

              <div className="mt-4 pt-4 border-t border-slate-200">
                <p className="text-xs font-medium text-slate-700 mb-2">
                  Discovered Tools (treated as untrusted external descriptions — enable selectively)
                </p>
                <div className="divide-y divide-slate-100">
                  {(srv.discoveredTools || []).map((t) => {
                    const enabled = (srv.enabledTools || []).includes(t.name);
                    return (
                      <div key={t.name} className="py-2.5 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <p className="text-xs font-mono font-medium text-slate-900">{t.name}</p>
                          <p className="text-xs text-slate-500">{t.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleTool(srv, t.name)}
                          disabled={srv.status === 'revoked'}
                          className={enabled ? secondaryBtnCls : primaryBtnCls}
                        >
                          {enabled ? 'Disable' : 'Enable'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </Panel>
          ))}
        </div>
      )}

      <Panel
        title="A2A Protocol Adapter"
        description="Separate from MCP — Agent-to-Agent delegation compatibility descriptor."
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-sm">
          <div>
            <p className="text-slate-700">
              AgentOS exposes an adapter capability card at <span className="font-mono text-xs text-slate-900">/.well-known/agent.json</span> so A2A-capable systems remain cleanly separated from MCP tool calls.
            </p>
            <p className="text-xs text-slate-500 mt-1">Stage 5 expands full bidirectional A2A task callbacks.</p>
          </div>
          <a
            href="/.well-known/agent.json"
            target="_blank"
            rel="noreferrer"
            className={secondaryBtnCls}
          >
            Inspect Agent Card
          </a>
        </div>
      </Panel>

      <Modal open={showAdd} title="Add Remote MCP Server" onClose={() => setShowAdd(false)}>
        <form onSubmit={handleAddServer} className="space-y-4">
          <div>
            <label className={labelCls}>Server Label</label>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="e.g. Documentation Search MCP" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Provider</label>
              <input className={inputCls} value={provider} onChange={(e) => setProvider(e.target.value)} maxLength={80} placeholder="Vendor name" />
            </div>
            <div>
              <label className={labelCls}>Auth Method</label>
              <select className={inputCls} value={authType} onChange={(e) => setAuthType(e.target.value as McpServerDoc['authType'])}>
                <option value="oauth2_pkce">OAuth 2.0 + PKCE</option>
                <option value="bearer_token">Bearer Token</option>
                <option value="api_key">API Key</option>
                <option value="none_demo">None (Demo)</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Remote Endpoint URL</label>
            <div className="flex gap-2">
              <input className={inputCls} value={endpointUrl} onChange={(e) => setEndpointUrl(e.target.value)} required maxLength={400} placeholder="https://api.example.com/mcp" />
              <button type="button" onClick={handleValidate} disabled={validating || !endpointUrl} className={secondaryBtnCls}>
                {validating ? 'Checking…' : 'Validate'}
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Backend blocks loopback, private RFC1918 IPs, metadata hosts, and unsafe redirects.
            </p>
          </div>
          {validationResult && (
            <div className={`p-3 rounded-md border text-xs ${validationResult.valid ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'}`}>
              <p className="font-medium">
                {validationResult.valid ? 'URL passed outbound safety checks' : 'URL rejected'}
              </p>
              {validationResult.reason && <p className="mt-1">{validationResult.reason}</p>}
              {validationResult.discovery?.note && <p className="mt-1">{validationResult.discovery.note}</p>}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowAdd(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" disabled={!name || !endpointUrl} className={primaryBtnCls}>Register Server</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

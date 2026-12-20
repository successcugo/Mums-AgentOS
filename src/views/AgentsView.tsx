import React, { useState } from 'react';
import {
  PageHeader,
  Panel,
  EmptyState,
  MetaRow,
  StatusText,
  RiskLabel,
  Modal,
  statusTone,
  inputCls,
  labelCls,
  primaryBtnCls,
  secondaryBtnCls,
  dangerBtnCls,
} from '../components/UiPrimitives';
import type { AgentDoc, EnterpriseSnapshot } from '../types';
import { createRecord, updateRecord, logAuditEvent } from '../lib/dataService';
import { makeId } from '../lib/hash';

const COMMON_SCOPES = [
  'context:read',
  'projects:read',
  'specs:read',
  'knowledge:read',
  'tasks:read',
  'tasks:write',
  'workflows:read',
  'research:read',
  'research:write',
  'content:read',
  'content:write',
  'wordpress:draft',
  'wordpress:publish:request',
  'youtube:read',
  'youtube:analytics',
  'youtube:upload:request',
  'commerce:read',
  'commerce:draft',
  'payments:read',
  'analytics:read',
];

export function AgentsView({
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
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: '',
    provider: 'External MCP Client',
    protocol: 'mcp' as AgentDoc['protocol'],
    role: '',
    maxRiskLevel: 2,
    projectIds: [] as string[],
    scopes: ['context:read', 'specs:read'] as string[],
  });

  const toggleItem = (list: string[], val: string) =>
    list.includes(val) ? list.filter((x) => x !== val) : [...list, val];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !workspaceId) return;
    setSaving(true);
    try {
      const id = makeId('agt');
      await createRecord('agents', id, {
        ownerId: uid,
        workspaceId,
        name: form.name.trim().slice(0, 120),
        provider: form.provider.trim().slice(0, 80),
        protocol: form.protocol,
        role: form.role.trim().slice(0, 160),
        status: 'active',
        projectIds: form.projectIds.slice(0, 30),
        scopes: form.scopes.slice(0, 40),
        maxRiskLevel: form.maxRiskLevel,
      });
      await logAuditEvent({
        ownerId: uid,
        workspaceId,
        actor: 'Owner',
        action: 'agent.register',
        domain: 'Agents',
        riskLevel: 2,
        outcome: 'allowed',
        details: `Registered ${form.protocol.toUpperCase()} agent "${form.name.trim()}".`,
      });
      setShowCreate(false);
      setForm({
        name: '',
        provider: 'External MCP Client',
        protocol: 'mcp',
        role: '',
        maxRiskLevel: 2,
        projectIds: [],
        scopes: ['context:read', 'specs:read'],
      });
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const setAgentStatus = async (agent: AgentDoc, status: AgentDoc['status']) => {
    await updateRecord('agents', agent.id, { status });
    await logAuditEvent({
      ownerId: uid,
      workspaceId,
      actor: 'Owner',
      action: `agent.${status}`,
      domain: 'Agents',
      riskLevel: status === 'revoked' ? 3 : 2,
      outcome: 'allowed',
      details: `Set agent "${agent.name}" status to ${status}.`,
    });
    await onReload();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agents"
        subtitle="Register internal, MCP, and A2A agents with least-privilege scopes and strict project isolation boundaries."
        action={
          <button
            type="button"
            disabled={!workspaceId}
            onClick={() => setShowCreate(true)}
            className={primaryBtnCls}
          >
            Register Agent
          </button>
        }
      />

      {data.agents.length === 0 ? (
        <Panel>
          <EmptyState
            title="No agents registered"
            description="Register an MCP or A2A agent and bind it to specific projects and OAuth scopes."
            actionLabel={workspaceId ? 'Register Agent' : undefined}
            onAction={() => setShowCreate(true)}
          />
        </Panel>
      ) : (
        <Panel>
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4">Agent</th>
                  <th className="py-2.5 pr-4">Protocol</th>
                  <th className="py-2.5 pr-4">Assigned Projects</th>
                  <th className="py-2.5 pr-4">Max Risk</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {data.agents.map((agent) => {
                  const projectNames = (agent.projectIds || [])
                    .map((pid) => data.projects.find((p) => p.id === pid)?.name || pid)
                    .join(', ');
                  return (
                    <tr key={agent.id} className="align-top">
                      <td className="py-3.5 pr-4 max-w-xs">
                        <p className="font-medium text-slate-900">{agent.name}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{agent.role || agent.provider}</p>
                        <MetaRow items={[`${(agent.scopes || []).length} scopes`, agent.provider]} />
                      </td>
                      <td className="py-3.5 pr-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {agent.protocol.toUpperCase()}
                      </td>
                      <td className="py-3.5 pr-4 text-xs text-slate-700 max-w-[200px]">
                        {projectNames || 'None assigned'}
                      </td>
                      <td className="py-3.5 pr-4 whitespace-nowrap">
                        <RiskLabel level={agent.maxRiskLevel} />
                      </td>
                      <td className="py-3.5 pr-4 whitespace-nowrap">
                        <StatusText tone={statusTone(agent.status)}>{agent.status}</StatusText>
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          {agent.status === 'active' ? (
                            <button type="button" onClick={() => setAgentStatus(agent, 'paused')} className={secondaryBtnCls}>
                              Pause
                            </button>
                          ) : (
                            <button type="button" onClick={() => setAgentStatus(agent, 'active')} className={secondaryBtnCls}>
                              Activate
                            </button>
                          )}
                          {agent.status !== 'revoked' && (
                            <button type="button" onClick={() => setAgentStatus(agent, 'revoked')} className={dangerBtnCls}>
                              Revoke
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <Modal open={showCreate} title="Register AI Agent" onClose={() => setShowCreate(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Agent Name</label>
              <input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={120} placeholder="e.g. Newsletter Drafter" />
            </div>
            <div>
              <label className={labelCls}>Protocol Adapter</label>
              <select className={inputCls} value={form.protocol} onChange={(e) => setForm({ ...form, protocol: e.target.value as AgentDoc['protocol'] })}>
                <option value="mcp">MCP Client</option>
                <option value="a2a">A2A Adapter</option>
                <option value="internal">Internal Workflow Agent</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Provider</label>
              <input className={inputCls} value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} required maxLength={80} />
            </div>
            <div>
              <label className={labelCls}>Maximum Risk Level</label>
              <select className={inputCls} value={form.maxRiskLevel} onChange={(e) => setForm({ ...form, maxRiskLevel: Number(e.target.value) })}>
                <option value={1}>Level 1 (Read & Analyze)</option>
                <option value={2}>Level 2 (Drafts & Internal Updates)</option>
                <option value={3}>Level 3 (May Request Approval)</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Role Description</label>
            <input className={inputCls} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} maxLength={160} placeholder="Scope of responsibilities" />
          </div>
          <div>
            <label className={labelCls}>Isolated Project Access</label>
            <div className="grid grid-cols-2 gap-2 mt-1 max-h-28 overflow-y-auto border border-slate-200 rounded-md p-2.5">
              {data.projects.map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.projectIds.includes(p.id)}
                    onChange={() => setForm({ ...form, projectIds: toggleItem(form.projectIds, p.id) })}
                  />
                  <span className="truncate">{p.name}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <label className={labelCls}>Least-Privilege OAuth Scopes</label>
            <div className="grid grid-cols-2 gap-1.5 mt-1 max-h-36 overflow-y-auto border border-slate-200 rounded-md p-2.5">
              {COMMON_SCOPES.map((sc) => (
                <label key={sc} className="flex items-center gap-2 text-xs font-mono text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.scopes.includes(sc)}
                    onChange={() => setForm({ ...form, scopes: toggleItem(form.scopes, sc) })}
                  />
                  <span className="truncate">{sc}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowCreate(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? 'Saving…' : 'Register Agent'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

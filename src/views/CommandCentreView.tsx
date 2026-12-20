import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import {
  PageHeader,
  Panel,
  MetaRow,
  StatusText,
  statusTone,
  primaryBtnCls,
  secondaryBtnCls,
} from '../components/UiPrimitives';
import type { EnterpriseSnapshot, NavSection, RuntimeInfo } from '../types';
import { CONNECTION_STATUS_LABELS } from '../types';
import { formatTimestamp } from '../lib/hash';

export function CommandCentreView({
  data,
  runtime,
  seeding,
  onSeedDemo,
  onNavigate,
}: {
  data: EnterpriseSnapshot;
  runtime: RuntimeInfo | null;
  seeding: boolean;
  onSeedDemo: () => void;
  onNavigate: (s: NavSection) => void;
}) {
  const pendingApprovals = data.approvals.filter((a) => a.status === 'pending');
  const activeAgents = data.agents.filter((a) => a.status === 'active');
  const activeProjects = data.projects.filter((p) => p.status === 'active');
  const openTasks = data.tasks.filter((t) =>
    ['queued', 'in_progress', 'awaiting_approval'].includes(t.status),
  );

  const taskStatusData = [
    { name: 'Queued', count: data.tasks.filter((t) => t.status === 'queued').length },
    { name: 'In Progress', count: data.tasks.filter((t) => t.status === 'in_progress').length },
    { name: 'Awaiting Approval', count: data.tasks.filter((t) => t.status === 'awaiting_approval').length },
    { name: 'Completed', count: data.tasks.filter((t) => t.status === 'completed').length },
  ];

  const isEmpty = data.projects.length === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Command Centre"
        subtitle="Operational overview across your isolated online businesses, AI agents, external service connections, and pending approvals."
        action={
          isEmpty ? (
            <button type="button" onClick={onSeedDemo} disabled={seeding} className={primaryBtnCls}>
              {seeding ? 'Setting up workspace…' : 'Load Enterprise Demo Data'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('approvals')}
              className={primaryBtnCls}
            >
              Review Approvals ({pendingApprovals.length})
            </button>
          )
        }
      />

      {isEmpty && (
        <Panel
          title="Initialize your enterprise workspace"
          description="One-time setup populates KVR, WHY BIBLE, Scripture Nuggets, Natural Health Benefits, Money Behaviour Map, and KitchenWhales with isolated constitutions, agents, demo connectors, and approval requests."
          action={
            <button type="button" onClick={onSeedDemo} disabled={seeding} className={secondaryBtnCls}>
              {seeding ? 'Initializing…' : 'Initialize Demo Enterprise'}
            </button>
          }
        >
          <p className="text-sm text-slate-600">
            All records are saved privately under your Firebase account ID in Cloud Firestore. External business services start clearly labeled as Demo or Not configured so no live publishing, emailing, or payment call can execute accidentally.
          </p>
        </Panel>
      )}

      {/* Key Operational Counters (clean flat hairline grid, tabular numerals) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Active Businesses & Projects', value: activeProjects.length, target: 'projects' as NavSection, note: `${data.projectSpecs.length} spec versions` },
          { label: 'Active Agents', value: activeAgents.length, target: 'agents' as NavSection, note: `${data.oauthGrants.filter((g) => g.status === 'active').length} active OAuth grants` },
          { label: 'Open Delegated Tasks', value: openTasks.length, target: 'tasks' as NavSection, note: `${data.workflows.length} workflows` },
          { label: 'Pending Approvals', value: pendingApprovals.length, target: 'approvals' as NavSection, note: 'Level 3 & 4 actions' },
        ].map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={() => onNavigate(kpi.target)}
            className="text-left bg-white border border-slate-200 rounded-lg p-5 hover:border-slate-300 transition-colors"
          >
            <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
            <p className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-900">
              {kpi.value}
            </p>
            <p className="mt-1 text-xs text-slate-500">{kpi.note}</p>
          </button>
        ))}
      </div>

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-6">
          <Panel
            title="Pending Human Approvals"
            description="Sensitive actions bound to SHA-256 payload hashes. Agents can never self-approve."
            action={
              <button
                type="button"
                onClick={() => onNavigate('approvals')}
                className="text-xs font-medium text-teal-700 hover:underline flex items-center gap-1"
              >
                <span>Open inbox</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            }
          >
            {pendingApprovals.length === 0 ? (
              <p className="text-sm text-slate-500 py-4">No approvals currently awaiting review.</p>
            ) : (
              <div className="divide-y divide-slate-200 -my-2">
                {pendingApprovals.slice(0, 4).map((item) => {
                  const project = data.projects.find((p) => p.id === item.projectId);
                  return (
                    <div key={item.id} className="py-3.5 flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900">{item.summary}</p>
                        <MetaRow
                          items={[
                            project?.name || item.projectId,
                            item.requestedByAgent,
                            `Level ${item.riskLevel}`,
                            item.mode === 'demo' ? 'Demo' : 'Live',
                          ]}
                        />
                        <p className="mt-1 text-xs font-mono text-slate-400 truncate">
                          {item.payloadHash.slice(0, 32)}…
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('approvals')}
                        className="text-xs font-medium text-teal-700 hover:underline shrink-0 whitespace-nowrap"
                      >
                        Review
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>

          <Panel title="Task Pipeline Distribution" description="Live count of delegated tasks stored in Firestore.">
            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={taskStatusData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      fontSize: 12,
                      borderRadius: 6,
                      border: '1px solid #e2e8f0',
                      boxShadow: 'none',
                    }}
                  />
                  <Bar dataKey="count" fill="#0f766e" radius={[4, 4, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </div>

        <div className="lg:col-span-5 space-y-6">
          <Panel
            title="Runtime & Deployment Target"
            description="Single Render Free Web Service architecture"
            action={
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                Configure
              </button>
            }
          >
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Hosting target</dt>
                <dd className="text-slate-900 font-medium text-right">Render Free Web Service</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Inbound MCP route</dt>
                <dd className="font-mono text-xs text-slate-800">/mcp</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">Protocol version</dt>
                <dd className="font-mono text-xs text-slate-800">{runtime?.mcpProtocolVersion || '2025-03-26'}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-slate-100 pb-2">
                <dt className="text-slate-500">UptimeRobot probe</dt>
                <dd className="font-mono text-xs text-slate-800">/health/live</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Operation mode</dt>
                <dd>
                  <StatusText tone={runtime?.mode === 'live' ? 'good' : 'warn'}>
                    {runtime?.mode === 'live' ? 'Live' : 'Demo (Safe Sandbox)'}
                  </StatusText>
                </dd>
              </div>
            </dl>
          </Panel>

          <Panel
            title="Connector Status Snapshot"
            description="Honest runtime state of business integrations"
            action={
              <button
                type="button"
                onClick={() => onNavigate('integrations')}
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                Manage
              </button>
            }
          >
            {data.connectors.length === 0 ? (
              <p className="text-sm text-slate-500">No connectors registered yet.</p>
            ) : (
              <div className="divide-y divide-slate-200 -my-2">
                {data.connectors.slice(0, 6).map((conn) => (
                  <div key={conn.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{conn.providerName}</p>
                      <p className="text-xs text-slate-500 truncate">{conn.authMethod}</p>
                    </div>
                    <StatusText tone={statusTone(conn.status)}>
                      {CONNECTION_STATUS_LABELS[conn.status] || conn.status}
                    </StatusText>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Recent Audit Activity" description="PII-redacted execution record">
            {data.auditEvents.length === 0 ? (
              <p className="text-sm text-slate-500">No audit entries recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-200 -my-2">
                {[...data.auditEvents].slice(0, 4).map((ev) => (
                  <div key={ev.id} className="py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono text-slate-800 truncate">{ev.action}</span>
                      <StatusText tone={statusTone(ev.outcome)}>{ev.outcome.replace(/_/g, ' ')}</StatusText>
                    </div>
                    <MetaRow items={[ev.actor, ev.domain, formatTimestamp(ev.createdAt)]} />
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

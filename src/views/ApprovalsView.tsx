import React, { useState } from 'react';
import {
  PageHeader,
  Panel,
  EmptyState,
  MetaRow,
  RiskLabel,
  StatusText,
  statusTone,
  primaryBtnCls,
  secondaryBtnCls,
  dangerBtnCls,
} from '../components/UiPrimitives';
import type { ApprovalDoc, EnterpriseSnapshot } from '../types';
import { updateRecord, logAuditEvent } from '../lib/dataService';
import { formatTimestamp } from '../lib/hash';

export function ApprovalsView({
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
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);

  const visible = data.approvals.filter((a) => (filter === 'pending' ? a.status === 'pending' : true));

  const decide = async (item: ApprovalDoc, nextStatus: 'approved' | 'rejected' | 'executed') => {
    setBusyId(item.id);
    try {
      await updateRecord('approvals', item.id, {
        status: nextStatus,
        decidedBy: uid,
        decisionNote:
          nextStatus === 'executed'
            ? 'Marked executed in Demo mode (no live publishing, sending, or payments triggered).'
            : nextStatus === 'approved'
              ? 'Approved by human owner for exact bound payload hash.'
              : 'Rejected by human owner.',
      });
      await logAuditEvent({
        ownerId: uid,
        workspaceId,
        projectId: item.projectId,
        actor: 'Owner',
        action: `approval.${nextStatus}`,
        domain: 'Approvals',
        riskLevel: item.riskLevel as 1 | 2 | 3 | 4,
        outcome: nextStatus === 'rejected' ? 'blocked' : 'allowed',
        details: `${item.toolName} (${item.payloadHash.slice(0, 18)}…) set to ${nextStatus}.`,
      });
      await onReload();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approvals"
        subtitle="Human-only approval inbox for Level 3 and Level 4 operations. Every decision is bound to an immutable SHA-256 payload hash — modified payloads require a new approval."
      />

      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setFilter('pending')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
            filter === 'pending' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Pending Review
        </button>
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
            filter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          All History
        </button>
      </div>

      {visible.length === 0 ? (
        <Panel>
          <EmptyState
            title="No approvals awaiting review"
            description="When an agent calls a Level 3 tool (publishing, uploading, sending email, live pricing, or refunds), it appears here bound to its exact payload hash."
          />
        </Panel>
      ) : (
        <div className="space-y-4">
          {visible.map((item) => {
            const project = data.projects.find((p) => p.id === item.projectId);
            return (
              <Panel
                key={item.id}
                title={item.summary}
                description={`${item.toolName} · Requested by ${item.requestedByAgent}`}
                action={<StatusText tone={statusTone(item.status)}>{item.status}</StatusText>}
              >
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <MetaRow
                      items={[
                        project?.name || item.projectId,
                        item.mode === 'demo' ? 'Demo Mode (Safe)' : 'Live Mode',
                        formatTimestamp(item.createdAt),
                      ]}
                    />
                    <RiskLabel level={item.riskLevel} />
                  </div>

                  {item.payloadPreview && (
                    <pre className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs font-mono text-slate-800 overflow-x-auto">
                      {item.payloadPreview}
                    </pre>
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-200">
                    <p className="text-xs font-mono text-slate-500 break-all">
                      Bound hash: {item.payloadHash}
                    </p>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => decide(item, 'rejected')}
                            className={dangerBtnCls}
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => decide(item, 'approved')}
                            className={primaryBtnCls}
                          >
                            Approve Exact Payload
                          </button>
                        </>
                      )}
                      {item.status === 'approved' && (
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => decide(item, 'executed')}
                          className={secondaryBtnCls}
                        >
                          Simulate Demo Execution
                        </button>
                      )}
                    </div>
                  </div>
                  {item.decisionNote && (
                    <p className="text-xs text-slate-500">{item.decisionNote}</p>
                  )}
                </div>
              </Panel>
            );
          })}
        </div>
      )}
    </div>
  );
}

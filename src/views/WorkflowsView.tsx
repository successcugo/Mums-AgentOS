import React, { useEffect, useState } from 'react';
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
} from '../components/UiPrimitives';
import type { EnterpriseSnapshot, WorkflowDoc } from '../types';
import { createRecord, updateRecord, logAuditEvent } from '../lib/dataService';
import { makeId } from '../lib/hash';

export function WorkflowsView({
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
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState(data.projects[0]?.id || '');
  const [triggerType, setTriggerType] = useState<WorkflowDoc['triggerType']>('manual');
  const [assignedAgentId, setAssignedAgentId] = useState(data.agents[0]?.id || '');
  const [stepsText, setStepsText] = useState('Load active project constitution\nExecute research brief\nSubmit draft for Level 3 review');
  const [requiresApproval, setRequiresApproval] = useState(true);

  useEffect(() => {
    if (!projectId && data.projects[0]?.id) setProjectId(data.projects[0].id);
  }, [data.projects, projectId]);

  useEffect(() => {
    if (!assignedAgentId && data.agents[0]?.id) setAssignedAgentId(data.agents[0].id);
  }, [data.agents, assignedAgentId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !projectId || !workspaceId) return;
    const id = makeId('wf');
    await createRecord('workflows', id, {
      ownerId: uid,
      workspaceId,
      projectId,
      name: name.trim().slice(0, 140),
      triggerType,
      assignedAgentId: assignedAgentId || '',
      steps: stepsText.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 20),
      requiresApproval,
      status: 'active',
      runCount: 0,
    });
    await logAuditEvent({
      ownerId: uid,
      workspaceId,
      projectId,
      actor: 'Owner',
      action: 'workflow.create',
      domain: 'Workflows',
      riskLevel: 2,
      outcome: 'allowed',
      details: `Created workflow "${name.trim()}".`,
    });
    setName('');
    setShowCreate(false);
    await onReload();
  };

  const handleRunDemo = async (wf: WorkflowDoc) => {
    await updateRecord('workflows', wf.id, { runCount: (wf.runCount || 0) + 1 });
    await createRecord('tasks', makeId('task'), {
      ownerId: uid,
      workspaceId,
      projectId: wf.projectId,
      title: `Workflow Run: ${wf.name}`,
      objective: `Triggered asynchronously from workflow definition (${wf.triggerType}).`,
      assignedAgentId: wf.assignedAgentId || '',
      riskLevel: wf.requiresApproval ? 3 : 2,
      status: wf.requiresApproval ? 'awaiting_approval' : 'queued',
      idempotencyKey: `${wf.id}-${Date.now()}`,
    });
    await logAuditEvent({
      ownerId: uid,
      workspaceId,
      projectId: wf.projectId,
      actor: 'Owner',
      action: 'workflow.start_demo',
      domain: 'Workflows',
      riskLevel: wf.requiresApproval ? 3 : 2,
      outcome: 'demo_executed',
      details: `Queued durable task from "${wf.name}" in Demo mode.`,
    });
    await onReload();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workflows"
        subtitle="Durable multi-step automation recipes. Scheduled triggers expect an external scheduler because Render Free Tier sleeps when idle."
        action={
          <button type="button" disabled={!workspaceId || data.projects.length === 0} onClick={() => setShowCreate(true)} className={primaryBtnCls}>
            New Workflow
          </button>
        }
      />

      {data.workflows.length === 0 ? (
        <Panel>
          <EmptyState
            title="No workflows configured"
            description="Create a repeatable pipeline linking a project constitution, agent, and optional approval gate."
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {data.workflows.map((wf) => {
            const project = data.projects.find((p) => p.id === wf.projectId);
            const agent = data.agents.find((a) => a.id === wf.assignedAgentId);
            return (
              <Panel
                key={wf.id}
                title={wf.name}
                description={project?.name || wf.projectId}
                action={<StatusText tone={statusTone(wf.status)}>{wf.status}</StatusText>}
              >
                <MetaRow
                  items={[
                    `Trigger: ${wf.triggerType.replace(/_/g, ' ')}`,
                    agent ? `Agent: ${agent.name}` : 'Unassigned',
                    `${wf.runCount || 0} runs`,
                    wf.requiresApproval ? 'Approval gated' : 'Autonomous draft',
                  ]}
                />
                <ol className="mt-4 space-y-1.5 text-sm text-slate-700 border-t border-slate-100 pt-3">
                  {(wf.steps || []).map((step, i) => (
                    <li key={i} className="flex gap-2.5">
                      <span className="font-mono text-xs text-slate-400 mt-0.5 tabular-nums">0{i + 1}.</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
                <div className="mt-4 pt-3 border-t border-slate-100 flex justify-end">
                  <button type="button" onClick={() => handleRunDemo(wf)} className={secondaryBtnCls}>
                    Run in Demo Mode
                  </button>
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      <Modal open={showCreate} title="Create Enterprise Workflow" onClose={() => setShowCreate(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className={labelCls}>Workflow Name</label>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required maxLength={140} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Project</label>
              <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)} required>
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Trigger Type</label>
              <select className={inputCls} value={triggerType} onChange={(e) => setTriggerType(e.target.value as WorkflowDoc['triggerType'])}>
                <option value="manual">Manual</option>
                <option value="external_scheduler">External Scheduler</option>
                <option value="callback">Callback Event</option>
                <option value="approval_event">Approval Event</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Assigned Agent</label>
            <select className={inputCls} value={assignedAgentId} onChange={(e) => setAssignedAgentId(e.target.value)}>
              <option value="">None</option>
              {data.agents.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Steps (one per line)</label>
            <textarea className={inputCls} rows={4} value={stepsText} onChange={(e) => setStepsText(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={requiresApproval} onChange={(e) => setRequiresApproval(e.target.checked)} />
            Require Level 3 human approval before final output
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowCreate(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" className={primaryBtnCls}>Create Workflow</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

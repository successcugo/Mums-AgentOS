import React, { useEffect, useState } from 'react';
import {
  PageHeader,
  Panel,
  EmptyState,
  MetaRow,
  RiskLabel,
  StatusText,
  Modal,
  statusTone,
  inputCls,
  labelCls,
  primaryBtnCls,
  secondaryBtnCls,
} from '../components/UiPrimitives';
import type { EnterpriseSnapshot, TaskDoc } from '../types';
import { createRecord, updateRecord, logAuditEvent } from '../lib/dataService';
import { makeId } from '../lib/hash';

export function TasksView({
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
  const [filter, setFilter] = useState('all');
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [projectId, setProjectId] = useState(data.projects[0]?.id || '');
  const [assignedAgentId, setAssignedAgentId] = useState(data.agents[0]?.id || '');
  const [riskLevel, setRiskLevel] = useState(2);
  const [deadline, setDeadline] = useState('');

  useEffect(() => {
    if (!projectId && data.projects[0]?.id) setProjectId(data.projects[0].id);
  }, [data.projects, projectId]);

  useEffect(() => {
    if (!assignedAgentId && data.agents[0]?.id) setAssignedAgentId(data.agents[0].id);
  }, [data.agents, assignedAgentId]);

  const filtered = data.tasks.filter((t) => (filter === 'all' ? true : t.status === filter));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !projectId || !workspaceId) return;
    const proj = data.projects.find((p) => p.id === projectId);
    const id = makeId('task');
    await createRecord('tasks', id, {
      ownerId: uid,
      workspaceId,
      projectId,
      title: title.trim().slice(0, 180),
      objective: objective.trim().slice(0, 1200),
      specVersion: proj?.activeSpecVersion || 1,
      assignedAgentId: assignedAgentId || '',
      allowedTools: ['agentos.specs.get_active', 'agentos.tasks.submit_result'],
      riskLevel,
      status: 'queued',
      idempotencyKey: `${id}-v1`,
      deadline: deadline || '',
    });
    await logAuditEvent({
      ownerId: uid,
      workspaceId,
      projectId,
      actor: 'Owner',
      action: 'task.delegate',
      domain: 'Tasks',
      riskLevel: riskLevel as 1 | 2 | 3 | 4,
      outcome: 'allowed',
      details: `Created delegation contract "${title.trim()}".`,
    });
    setTitle('');
    setObjective('');
    setDeadline('');
    setShowCreate(false);
    await onReload();
  };

  const advanceStatus = async (task: TaskDoc, status: TaskDoc['status']) => {
    await updateRecord('tasks', task.id, { status });
    await logAuditEvent({
      ownerId: uid,
      workspaceId,
      projectId: task.projectId,
      actor: 'Owner',
      action: `task.${status}`,
      domain: 'Tasks',
      riskLevel: task.riskLevel as 1 | 2 | 3 | 4,
      outcome: 'allowed',
      details: `Transitioned "${task.title}" to ${status}.`,
    });
    await onReload();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tasks"
        subtitle="Durable delegation contracts storing active specification version, idempotency keys, risk level, and deliverable summaries across server restarts."
        action={
          <button type="button" disabled={!workspaceId || data.projects.length === 0} onClick={() => setShowCreate(true)} className={primaryBtnCls}>
            Delegate Task
          </button>
        }
      />

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {['all', 'queued', 'in_progress', 'awaiting_approval', 'completed'].map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setFilter(st)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              filter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {st === 'all' ? 'All Tasks' : st.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <Panel>
          <EmptyState title="No tasks in this view" description="Delegate a structured task contract bound to a project constitution." />
        </Panel>
      ) : (
        <Panel>
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4">Delegation Contract</th>
                  <th className="py-2.5 pr-4">Project / Spec</th>
                  <th className="py-2.5 pr-4">Risk</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((task) => {
                  const project = data.projects.find((p) => p.id === task.projectId);
                  const agent = data.agents.find((a) => a.id === task.assignedAgentId);
                  return (
                    <tr key={task.id} className="align-top">
                      <td className="py-3.5 pr-4 max-w-md">
                        <p className="font-medium text-slate-900">{task.title}</p>
                        {task.objective && <p className="text-xs text-slate-500 mt-0.5">{task.objective}</p>}
                        {task.deliverableSummary && (
                          <p className="text-xs text-emerald-700 mt-1">Deliverable: {task.deliverableSummary}</p>
                        )}
                        <MetaRow
                          items={[
                            agent?.name || 'Unassigned',
                            task.idempotencyKey ? `Key: ${task.idempotencyKey}` : null,
                            task.deadline ? `Due ${task.deadline}` : null,
                          ]}
                        />
                      </td>
                      <td className="py-3.5 pr-4 text-xs text-slate-700 whitespace-nowrap">
                        {project?.name || task.projectId} · v{task.specVersion || 1}
                      </td>
                      <td className="py-3.5 pr-4 whitespace-nowrap">
                        <RiskLabel level={task.riskLevel} />
                      </td>
                      <td className="py-3.5 pr-4 whitespace-nowrap">
                        <StatusText tone={statusTone(task.status)}>{task.status.replace(/_/g, ' ')}</StatusText>
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          {task.status === 'queued' && (
                            <button type="button" onClick={() => advanceStatus(task, 'in_progress')} className={secondaryBtnCls}>Start</button>
                          )}
                          {(task.status === 'in_progress' || task.status === 'awaiting_approval') && (
                            <button type="button" onClick={() => advanceStatus(task, 'completed')} className={primaryBtnCls}>Complete</button>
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

      <Modal open={showCreate} title="Create Delegation Contract" onClose={() => setShowCreate(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className={labelCls}>Task Title</label>
            <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={180} />
          </div>
          <div>
            <label className={labelCls}>Objective & Constraints</label>
            <textarea className={inputCls} rows={3} value={objective} onChange={(e) => setObjective(e.target.value)} maxLength={1200} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Project</label>
              <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Assigned Agent</label>
              <select className={inputCls} value={assignedAgentId} onChange={(e) => setAssignedAgentId(e.target.value)}>
                <option value="">Unassigned</option>
                {data.agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Risk Level</label>
              <select className={inputCls} value={riskLevel} onChange={(e) => setRiskLevel(Number(e.target.value))}>
                <option value={1}>Level 1 · Low Risk</option>
                <option value={2}>Level 2 · Controlled</option>
                <option value={3}>Level 3 · Approval Required</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Deadline</label>
              <input type="date" className={inputCls} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowCreate(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" className={primaryBtnCls}>Create Contract</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

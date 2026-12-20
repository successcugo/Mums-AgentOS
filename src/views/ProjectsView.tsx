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
} from '../components/UiPrimitives';
import type { EnterpriseSnapshot, ProjectDoc, ProjectSpecDoc } from '../types';
import { createRecord, updateRecord, logAuditEvent } from '../lib/dataService';
import { makeId } from '../lib/hash';

export function ProjectsView({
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
  const [selectedId, setSelectedId] = useState<string>(data.projects[0]?.id || '');
  const [showNewProject, setShowNewProject] = useState(false);
  const [showNewSpec, setShowNewSpec] = useState(false);
  const [saving, setSaving] = useState(false);

  const [newName, setNewName] = useState('');
  const [newCat, setNewCat] = useState<ProjectDoc['category']>('editorial');
  const [newSummary, setNewSummary] = useState('');

  const selectedProject = data.projects.find((p) => p.id === selectedId) || data.projects[0];
  const projectSpecs = selectedProject
    ? data.projectSpecs
        .filter((s) => s.projectId === selectedProject.id)
        .sort((a, b) => b.version - a.version)
    : [];
  const activeSpec = projectSpecs.find((s) => s.isActive) || projectSpecs[0];

  const [specForm, setSpecForm] = useState({
    title: '',
    audience: '',
    brandRules: '',
    contentInstructions: '',
    prohibitedClaims: '',
    approvalRequirements: '',
    outputTemplate: '',
  });

  const openNewSpecModal = () => {
    if (!selectedProject) return;
    setSpecForm({
      title: activeSpec?.title || `${selectedProject.name} Constitution`,
      audience: activeSpec?.audience || '',
      brandRules: activeSpec?.brandRules || '',
      contentInstructions: activeSpec?.contentInstructions || '',
      prohibitedClaims: activeSpec?.prohibitedClaims || '',
      approvalRequirements: activeSpec?.approvalRequirements || '',
      outputTemplate: activeSpec?.outputTemplate || '',
    });
    setShowNewSpec(true);
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !workspaceId) return;
    setSaving(true);
    try {
      const id = makeId('proj');
      await createRecord('projects', id, {
        ownerId: uid,
        workspaceId,
        name: newName.trim().slice(0, 120),
        category: newCat,
        summary: newSummary.trim().slice(0, 600),
        activeSpecVersion: 1,
        status: 'active',
      });
      await createRecord('projectSpecs', `${id}-v1`, {
        ownerId: uid,
        workspaceId,
        projectId: id,
        version: 1,
        title: `${newName.trim()} Operating Constitution`,
        audience: 'Define target audience here.',
        brandRules: 'Keep instructions isolated to this brand.',
        contentInstructions: 'Structure drafts cleanly with citations.',
        prohibitedClaims: 'Do not make unverified claims.',
        approvalRequirements: 'Public actions require Level 3 human approval.',
        outputTemplate: 'Summary · Key Points · Sources · Next Steps',
        isActive: true,
      });
      await logAuditEvent({
        ownerId: uid,
        workspaceId,
        projectId: id,
        actor: 'Owner',
        action: 'project.create',
        domain: 'Projects',
        riskLevel: 2,
        outcome: 'allowed',
        details: `Created isolated project ${newName.trim()} with constitution v1.`,
      });
      setNewName('');
      setNewSummary('');
      setShowNewProject(false);
      setSelectedId(id);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  const handlePublishSpecVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject || !workspaceId) return;
    setSaving(true);
    try {
      const nextVersion = (projectSpecs[0]?.version || 0) + 1;
      for (const old of projectSpecs.filter((s) => s.isActive)) {
        await updateRecord('projectSpecs', old.id, { isActive: false });
      }
      await createRecord('projectSpecs', `${selectedProject.id}-v${nextVersion}`, {
        ownerId: uid,
        workspaceId,
        projectId: selectedProject.id,
        version: nextVersion,
        title: specForm.title.trim().slice(0, 160),
        audience: specForm.audience.slice(0, 400),
        brandRules: specForm.brandRules.slice(0, 2000),
        contentInstructions: specForm.contentInstructions.slice(0, 2000),
        prohibitedClaims: specForm.prohibitedClaims.slice(0, 1200),
        approvalRequirements: specForm.approvalRequirements.slice(0, 1000),
        outputTemplate: specForm.outputTemplate.slice(0, 1200),
        isActive: true,
      });
      await updateRecord('projects', selectedProject.id, {
        activeSpecVersion: nextVersion,
      });
      await logAuditEvent({
        ownerId: uid,
        workspaceId,
        projectId: selectedProject.id,
        actor: 'Owner',
        action: 'project_spec.publish_version',
        domain: 'Constitutions',
        riskLevel: 2,
        outcome: 'allowed',
        details: `Published constitution v${nextVersion} for ${selectedProject.name}.`,
      });
      setShowNewSpec(false);
      await onReload();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Businesses & Projects"
        subtitle="Manage isolated brands, channels, and their versioned operating constitutions. Instructions are never merged across brands."
        action={
          <button
            type="button"
            disabled={!workspaceId}
            onClick={() => setShowNewProject(true)}
            className={primaryBtnCls}
          >
            New Project
          </button>
        }
      />

      {data.projects.length === 0 ? (
        <Panel>
          <EmptyState
            title="No businesses or projects yet"
            description="Create your first isolated brand or initialize the Demo enterprise workspace from the Command Centre."
            actionLabel={workspaceId ? 'Create Project' : undefined}
            onAction={() => setShowNewProject(true)}
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4">
            <Panel title="Project Directory" description={`${data.projects.length} isolated projects`}>
              <div className="divide-y divide-slate-200 -my-2">
                {data.projects.map((p) => {
                  const isSel = selectedProject?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedId(p.id)}
                      className={`w-full text-left py-3 px-2 -mx-2 rounded-md transition-colors ${
                        isSel ? 'bg-slate-100' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">{p.name}</span>
                        <StatusText tone={statusTone(p.status)}>{p.status}</StatusText>
                      </div>
                      <MetaRow items={[p.category, `Constitution v${p.activeSpecVersion}`]} />
                    </button>
                  );
                })}
              </div>
            </Panel>
          </div>

          <div className="lg:col-span-8 space-y-6">
            {selectedProject && (
              <>
                <Panel
                  title={selectedProject.name}
                  description={selectedProject.summary || 'Isolated project workspace'}
                  action={
                    <button type="button" onClick={openNewSpecModal} className={secondaryBtnCls}>
                      Publish New Spec Version
                    </button>
                  }
                >
                  {activeSpec ? (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                        <h3 className="text-sm font-semibold text-slate-900">{activeSpec.title}</h3>
                        <span className="text-xs font-mono text-teal-700 font-medium">
                          Active · v{activeSpec.version}
                        </span>
                      </div>
                      <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4 text-sm">
                        <div>
                          <dt className="text-xs font-medium text-slate-500">Target Audience</dt>
                          <dd className="mt-1 text-slate-800">{activeSpec.audience || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-slate-500">Output Template</dt>
                          <dd className="mt-1 font-mono text-xs text-slate-800">{activeSpec.outputTemplate || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-slate-500">Brand & Voice Rules</dt>
                          <dd className="mt-1 text-slate-800 whitespace-pre-wrap">{activeSpec.brandRules || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-slate-500">Content Instructions</dt>
                          <dd className="mt-1 text-slate-800 whitespace-pre-wrap">{activeSpec.contentInstructions || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-red-700">Prohibited Claims</dt>
                          <dd className="mt-1 text-slate-800 whitespace-pre-wrap">{activeSpec.prohibitedClaims || '—'}</dd>
                        </div>
                        <div>
                          <dt className="text-xs font-medium text-amber-700">Approval Requirements</dt>
                          <dd className="mt-1 text-slate-800 whitespace-pre-wrap">{activeSpec.approvalRequirements || '—'}</dd>
                        </div>
                      </dl>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">No constitution published yet for this project.</p>
                  )}
                </Panel>

                <Panel title="Constitution Version History" description="Immutable history preserving every prior specification version">
                  <div className="divide-y divide-slate-200 -my-2">
                    {projectSpecs.map((s) => (
                      <div key={s.id} className="py-3 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">{s.title}</p>
                          <MetaRow items={[`Version ${s.version}`, s.isActive ? 'Currently Active' : 'Archived Snapshot']} />
                        </div>
                        <span className="text-xs font-mono text-slate-500 shrink-0">v{s.version}</span>
                      </div>
                    ))}
                  </div>
                </Panel>
              </>
            )}
          </div>
        </div>
      )}

      <Modal open={showNewProject} title="Create Isolated Project" onClose={() => setShowNewProject(false)}>
        <form onSubmit={handleCreateProject} className="space-y-4">
          <div>
            <label className={labelCls}>Project / Brand Name</label>
            <input className={inputCls} value={newName} onChange={(e) => setNewName(e.target.value)} required maxLength={120} placeholder="e.g. Digital Publishing Lab" />
          </div>
          <div>
            <label className={labelCls}>Category</label>
            <select className={inputCls} value={newCat} onChange={(e) => setNewCat(e.target.value as ProjectDoc['category'])}>
              <option value="editorial">Editorial</option>
              <option value="media">Media</option>
              <option value="commerce">Commerce</option>
              <option value="research">Research</option>
              <option value="finance">Finance</option>
              <option value="operations">Operations</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Summary</label>
            <textarea className={inputCls} rows={3} value={newSummary} onChange={(e) => setNewSummary(e.target.value)} maxLength={600} placeholder="Purpose, channels, and isolation boundaries." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowNewProject(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? 'Creating…' : 'Create Project'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={showNewSpec} title="Publish New Constitution Version" onClose={() => setShowNewSpec(false)}>
        <form onSubmit={handlePublishSpecVersion} className="space-y-3.5">
          <div>
            <label className={labelCls}>Constitution Title</label>
            <input className={inputCls} value={specForm.title} onChange={(e) => setSpecForm({ ...specForm, title: e.target.value })} required maxLength={160} />
          </div>
          <div>
            <label className={labelCls}>Target Audience</label>
            <input className={inputCls} value={specForm.audience} onChange={(e) => setSpecForm({ ...specForm, audience: e.target.value })} maxLength={400} />
          </div>
          <div>
            <label className={labelCls}>Brand Rules</label>
            <textarea className={inputCls} rows={2} value={specForm.brandRules} onChange={(e) => setSpecForm({ ...specForm, brandRules: e.target.value })} maxLength={2000} />
          </div>
          <div>
            <label className={labelCls}>Content Instructions</label>
            <textarea className={inputCls} rows={2} value={specForm.contentInstructions} onChange={(e) => setSpecForm({ ...specForm, contentInstructions: e.target.value })} maxLength={2000} />
          </div>
          <div>
            <label className={labelCls}>Prohibited Claims</label>
            <textarea className={inputCls} rows={2} value={specForm.prohibitedClaims} onChange={(e) => setSpecForm({ ...specForm, prohibitedClaims: e.target.value })} maxLength={1200} />
          </div>
          <div>
            <label className={labelCls}>Approval Requirements</label>
            <textarea className={inputCls} rows={2} value={specForm.approvalRequirements} onChange={(e) => setSpecForm({ ...specForm, approvalRequirements: e.target.value })} maxLength={1000} />
          </div>
          <div>
            <label className={labelCls}>Output Template</label>
            <input className={inputCls} value={specForm.outputTemplate} onChange={(e) => setSpecForm({ ...specForm, outputTemplate: e.target.value })} maxLength={1200} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowNewSpec(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" disabled={saving} className={primaryBtnCls}>{saving ? 'Publishing…' : 'Publish Version'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

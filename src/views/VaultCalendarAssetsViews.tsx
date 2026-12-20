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
  dangerBtnCls,
} from '../components/UiPrimitives';
import type { AssetDoc, CalendarDoc, EnterpriseSnapshot, KnowledgeDoc } from '../types';
import { createRecord, deleteRecord, updateRecord, logAuditEvent } from '../lib/dataService';
import { isSafeExternalUrl, makeId } from '../lib/hash';

export function KnowledgeVaultView({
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
  const [projectFilter, setProjectFilter] = useState('all');
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<KnowledgeDoc['kind']>('reference');
  const [projectId, setProjectId] = useState(data.projects[0]?.id || '');
  const [summary, setSummary] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');

  useEffect(() => {
    if (!projectId && data.projects[0]?.id) setProjectId(data.projects[0].id);
  }, [data.projects, projectId]);

  const items = data.knowledgeItems.filter((k) =>
    projectFilter === 'all' ? true : k.projectId === projectFilter,
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !projectId || !workspaceId) return;
    await createRecord('knowledgeItems', makeId('know'), {
      ownerId: uid,
      workspaceId,
      projectId,
      title: title.trim().slice(0, 180),
      kind,
      summary: summary.trim().slice(0, 1600),
      sourceUrl: isSafeExternalUrl(sourceUrl) ? sourceUrl.trim().slice(0, 400) : '',
    });
    await logAuditEvent({
      ownerId: uid,
      workspaceId,
      projectId,
      actor: 'Owner',
      action: 'knowledge.create',
      domain: 'Knowledge Vault',
      riskLevel: 1,
      outcome: 'allowed',
      details: `Added ${kind} note "${title.trim()}".`,
    });
    setTitle('');
    setSummary('');
    setSourceUrl('');
    setShowAdd(false);
    await onReload();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Vault"
        subtitle="Project-isolated reference briefs, editorial policies, templates, and research records."
        action={
          <div className="flex items-center gap-2">
            <select
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
            >
              <option value="all">All Projects</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <button type="button" disabled={!workspaceId || data.projects.length === 0} onClick={() => setShowAdd(true)} className={primaryBtnCls}>
              Add Reference
            </button>
          </div>
        }
      />

      {items.length === 0 ? (
        <Panel>
          <EmptyState title="Knowledge Vault is empty" description="Add isolated brand references, policies, or research summaries." />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {items.map((item) => {
            const proj = data.projects.find((p) => p.id === item.projectId);
            return (
              <Panel
                key={item.id}
                title={item.title}
                description={`${proj?.name || item.projectId} · ${item.kind}`}
                action={
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteRecord('knowledgeItems', item.id);
                      await onReload();
                    }}
                    className={dangerBtnCls}
                  >
                    Remove
                  </button>
                }
              >
                <p className="text-sm text-slate-700">{item.summary || '—'}</p>
                {item.sourceUrl && isSafeExternalUrl(item.sourceUrl) && (
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block mt-3 text-xs font-medium text-teal-700 hover:underline break-all"
                  >
                    {item.sourceUrl}
                  </a>
                )}
              </Panel>
            );
          })}
        </div>
      )}

      <Modal open={showAdd} title="Add Knowledge Vault Reference" onClose={() => setShowAdd(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className={labelCls}>Title</label>
            <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={180} />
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
              <label className={labelCls}>Kind</label>
              <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as KnowledgeDoc['kind'])}>
                <option value="reference">Reference</option>
                <option value="policy">Policy</option>
                <option value="template">Template</option>
                <option value="research">Research</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Summary</label>
            <textarea className={inputCls} rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={1600} />
          </div>
          <div>
            <label className={labelCls}>External Source URL (optional)</label>
            <input className={inputCls} value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} maxLength={400} placeholder="https://..." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowAdd(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" className={primaryBtnCls}>Save Entry</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ContentCalendarView({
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
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState(data.projects[0]?.id || '');
  const [channel, setChannel] = useState<CalendarDoc['channel']>('wordpress');
  const [scheduledDate, setScheduledDate] = useState('2026-12-28');

  useEffect(() => {
    if (!projectId && data.projects[0]?.id) setProjectId(data.projects[0].id);
  }, [data.projects, projectId]);

  const sorted = [...data.calendarItems].sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !projectId || !workspaceId) return;
    await createRecord('calendarItems', makeId('cal'), {
      ownerId: uid,
      workspaceId,
      projectId,
      title: title.trim().slice(0, 180),
      channel,
      scheduledDate,
      status: 'idea',
      ownerAgent: data.agents[0]?.name || 'Owner',
    });
    setTitle('');
    setShowAdd(false);
    await onReload();
  };

  const advance = async (item: CalendarDoc, status: CalendarDoc['status']) => {
    await updateRecord('calendarItems', item.id, { status });
    await onReload();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Content Calendar"
        subtitle="Cross-brand editorial, video, email, and commerce schedule. Public releases still require Level 3 approval."
        action={
          <button type="button" disabled={!workspaceId || data.projects.length === 0} onClick={() => setShowAdd(true)} className={primaryBtnCls}>
            Schedule Item
          </button>
        }
      />

      {sorted.length === 0 ? (
        <Panel>
          <EmptyState title="No scheduled items" description="Schedule WordPress posts, YouTube episodes, or Brevo drafts across brands." />
        </Panel>
      ) : (
        <Panel>
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4">Date</th>
                  <th className="py-2.5 pr-4">Title</th>
                  <th className="py-2.5 pr-4">Brand / Project</th>
                  <th className="py-2.5 pr-4">Channel</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Next</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {sorted.map((item) => {
                  const proj = data.projects.find((p) => p.id === item.projectId);
                  return (
                    <tr key={item.id}>
                      <td className="py-3 pr-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">{item.scheduledDate}</td>
                      <td className="py-3 pr-4 font-medium text-slate-900">{item.title}</td>
                      <td className="py-3 pr-4 text-xs text-slate-600 whitespace-nowrap">{proj?.name || item.projectId}</td>
                      <td className="py-3 pr-4 text-xs text-slate-700 whitespace-nowrap capitalize">{item.channel}</td>
                      <td className="py-3 pr-4 whitespace-nowrap"><StatusText tone={statusTone(item.status)}>{item.status.replace(/_/g, ' ')}</StatusText></td>
                      <td className="py-3 text-right whitespace-nowrap">
                        {item.status === 'idea' && (
                          <button type="button" onClick={() => advance(item, 'draft')} className={secondaryBtnCls}>Move to Draft</button>
                        )}
                        {item.status === 'draft' && (
                          <button type="button" onClick={() => advance(item, 'in_review')} className={secondaryBtnCls}>Send to Review</button>
                        )}
                        {item.status === 'in_review' && (
                          <button type="button" onClick={() => advance(item, 'approved')} className={primaryBtnCls}>Approve</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <Modal open={showAdd} title="Schedule Content Item" onClose={() => setShowAdd(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className={labelCls}>Title</label>
            <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={180} />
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
              <label className={labelCls}>Channel</label>
              <select className={inputCls} value={channel} onChange={(e) => setChannel(e.target.value as CalendarDoc['channel'])}>
                <option value="wordpress">WordPress</option>
                <option value="youtube">YouTube</option>
                <option value="email">Email (Brevo)</option>
                <option value="commerce">Commerce (WooCommerce)</option>
                <option value="social">Social</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Scheduled Date</label>
            <input type="date" className={inputCls} value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowAdd(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" className={primaryBtnCls}>Schedule</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AssetsView({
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
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState(data.projects[0]?.id || '');
  const [assetType, setAssetType] = useState<AssetDoc['assetType']>('document');
  const [externalUrl, setExternalUrl] = useState('');
  const [provider, setProvider] = useState('Google Drive');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!projectId && data.projects[0]?.id) setProjectId(data.projects[0].id);
  }, [data.projects, projectId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !projectId || !workspaceId) return;
    await createRecord('assets', makeId('ast'), {
      ownerId: uid,
      workspaceId,
      projectId,
      name: name.trim().slice(0, 180),
      assetType,
      externalUrl: isSafeExternalUrl(externalUrl) ? externalUrl.trim().slice(0, 500) : '',
      provider: provider.trim().slice(0, 80),
      notes: notes.trim().slice(0, 500),
    });
    setName('');
    setExternalUrl('');
    setNotes('');
    setShowAdd(false);
    await onReload();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assets"
        subtitle="External URL metadata registry. Binary files are never stored on Render’s ephemeral disk or paid Firebase Storage buckets during the free-tier MVP."
        action={
          <button type="button" disabled={!workspaceId || data.projects.length === 0} onClick={() => setShowAdd(true)} className={primaryBtnCls}>
            Register Asset URL
          </button>
        }
      />

      {data.assets.length === 0 ? (
        <Panel>
          <EmptyState title="No asset metadata registered" description="Link external documents, thumbnails, videos, or datasets hosted outside Render." />
        </Panel>
      ) : (
        <Panel>
          <div className="divide-y divide-slate-200 -my-2">
            {data.assets.map((asset) => {
              const proj = data.projects.find((p) => p.id === asset.projectId);
              return (
                <div key={asset.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">{asset.name}</p>
                    <MetaRow items={[proj?.name || asset.projectId, asset.assetType, asset.provider || 'External Host']} />
                    {asset.notes && <p className="text-xs text-slate-500 mt-1">{asset.notes}</p>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {asset.externalUrl && isSafeExternalUrl(asset.externalUrl) && (
                      <a href={asset.externalUrl} target="_blank" rel="noreferrer" className={secondaryBtnCls}>Open Link</a>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteRecord('assets', asset.id);
                        await onReload();
                      }}
                      className={dangerBtnCls}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      <Modal open={showAdd} title="Register External Asset Metadata" onClose={() => setShowAdd(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className={labelCls}>Asset Name</label>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required maxLength={180} />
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
              <label className={labelCls}>Asset Type</label>
              <select className={inputCls} value={assetType} onChange={(e) => setAssetType(e.target.value as AssetDoc['assetType'])}>
                <option value="document">Document</option>
                <option value="image">Image</option>
                <option value="video">Video</option>
                <option value="audio">Audio</option>
                <option value="dataset">Dataset</option>
                <option value="link">Link</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Storage Provider Label</label>
              <input className={inputCls} value={provider} onChange={(e) => setProvider(e.target.value)} maxLength={80} />
            </div>
            <div>
              <label className={labelCls}>External HTTPS URL</label>
              <input className={inputCls} value={externalUrl} onChange={(e) => setExternalUrl(e.target.value)} required maxLength={500} placeholder="https://..." />
            </div>
          </div>
          <div>
            <label className={labelCls}>Notes</label>
            <textarea className={inputCls} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowAdd(false)} className={secondaryBtnCls}>Cancel</button>
            <button type="submit" className={primaryBtnCls}>Register Asset</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

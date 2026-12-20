import React, { useState } from 'react';
import {
  PageHeader,
  Panel,
  MetaRow,
  StatusText,
  Modal,
  statusTone,
  primaryBtnCls,
  secondaryBtnCls,
  dangerBtnCls,
} from '../components/UiPrimitives';
import {
  CONNECTION_STATUS_LABELS,
  type EnterpriseSnapshot,
  type ProviderCatalogEntry,
  type RuntimeInfo,
} from '../types';
import { upsertConnector, updateRecord, logAuditEvent } from '../lib/dataService';
import { formatFirestoreErrorMessage } from '../firebase';
import { formatTimestamp } from '../lib/hash';

export function IntegrationsView({
  uid,
  workspaceId,
  data,
  providers,
  runtime,
  onReload,
  onEnsureWorkspace,
}: {
  uid: string;
  workspaceId: string;
  data: EnterpriseSnapshot;
  providers: ProviderCatalogEntry[];
  runtime: RuntimeInfo | null;
  onReload: () => Promise<void>;
  onEnsureWorkspace?: () => Promise<string>;
}) {
  const [selectedProvider, setSelectedProvider] = useState<ProviderCatalogEntry | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const getConn = (providerId: string) =>
    data.connectors.find((c) => c.providerId === providerId);

  const openConnect = (entry: ProviderCatalogEntry) => {
    setActionError(null);
    const existing = getConn(entry.providerId);
    setSelectedProjectIds(existing?.projectIds || []);
    setSelectedProvider(entry);
  };

  const handleConfirmDemoConnect = async () => {
    if (!selectedProvider) return;
    setBusy(true);
    setActionError(null);
    try {
      const targetWorkspaceId = workspaceId || (onEnsureWorkspace ? await onEnsureWorkspace() : '');
      if (!targetWorkspaceId) {
        setActionError('Workspace is still initializing. Please try again in a moment.');
        return;
      }
      await upsertConnector({
        uid,
        workspaceId: targetWorkspaceId,
        providerId: selectedProvider.providerId,
        providerName: selectedProvider.providerName,
        authMethod: selectedProvider.authMethod,
        status: 'demo',
        accountLabel: `Demo · ${selectedProvider.providerName} sandbox`,
        scopes: selectedProvider.requiredScopes,
        projectIds: selectedProjectIds,
      });
      await logAuditEvent({
        ownerId: uid,
        workspaceId: targetWorkspaceId,
        actor: 'Owner',
        action: `connector.${selectedProvider.providerId}.demo_connect`,
        domain: 'Integrations',
        riskLevel: 2,
        outcome: 'demo_executed',
        details: `Enabled Demo connection for ${selectedProvider.providerName}. No real OAuth token issued.`,
      });
      setSelectedProvider(null);
      await onReload();
    } catch (err) {
      setActionError(formatFirestoreErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async (entry: ProviderCatalogEntry) => {
    const existing = getConn(entry.providerId);
    if (!existing) return;
    setActionError(null);
    try {
      await updateRecord('connectors', existing.id, {
        status: 'revoked',
        lastVerifiedAt: new Date().toISOString(),
      });
      await logAuditEvent({
        ownerId: uid,
        workspaceId: existing.workspaceId || workspaceId,
        actor: 'Owner',
        action: `connector.${entry.providerId}.revoke`,
        domain: 'Integrations',
        riskLevel: 3,
        outcome: 'allowed',
        details: `Disconnected/revoked ${entry.providerName} metadata record.`,
      });
      await onReload();
    } catch (err) {
      setActionError(formatFirestoreErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Integrations"
        subtitle="Authorize external business services directly from the dashboard when OAuth is supported. Non-OAuth API key providers are clearly labeled and never disguised as OAuth."
      />

      {actionError && !selectedProvider && (
        <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
          {actionError}
        </div>
      )}

      {providers.length === 0 ? (
        <Panel title="Loading provider catalog…">
          <p className="text-sm text-slate-600">
            Fetching supported integrations from the server. Click Sync in the top bar if this persists.
          </p>
        </Panel>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {providers.map((entry) => {
            const conn = getConn(entry.providerId);
            const status = conn?.status || (entry.envConfigured ? 'awaiting_auth' : 'not_configured');
            return (
              <Panel
                key={entry.providerId}
                className="flex flex-col"
                title={entry.providerName}
                description={entry.authLabel}
                action={
                  <StatusText tone={statusTone(status)}>
                    {CONNECTION_STATUS_LABELS[status] || status}
                  </StatusText>
                }
              >
                <div className="flex flex-col h-full justify-between space-y-4">
                  <div className="space-y-3 text-xs text-slate-600">
                    <MetaRow items={[entry.category, entry.supportsDirectOAuth ? 'Official OAuth flow' : 'Manual server credential']} />
                    <ul className="space-y-1 text-slate-700">
                      {entry.capabilities.map((cap) => (
                        <li key={cap}>— {cap}</li>
                      ))}
                    </ul>
                    {conn?.accountLabel && (
                      <p className="text-slate-500 pt-2 border-t border-slate-100">
                        {conn.accountLabel}
                        {conn.lastVerifiedAt ? ` · Checked ${formatTimestamp(conn.lastVerifiedAt)}` : ''}
                      </p>
                    )}
                    <p className="text-slate-500">{entry.billingNote}</p>
                  </div>

                  <div className="flex items-center gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => openConnect(entry)}
                      className={primaryBtnCls}
                    >
                      {conn?.status === 'demo' ? 'Configure / Reauthorise' : 'Connect'}
                    </button>
                    {conn && conn.status !== 'revoked' && (
                      <button
                        type="button"
                        onClick={() => handleDisconnect(entry)}
                        className={dangerBtnCls}
                      >
                        Disconnect
                      </button>
                    )}
                  </div>
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(selectedProvider)}
        title={selectedProvider ? `Connect ${selectedProvider.providerName}` : ''}
        onClose={() => setSelectedProvider(null)}
      >
        {selectedProvider && (
          <div className="space-y-4 text-sm">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-1.5">
              <p className="text-xs font-medium text-slate-800">
                Authentication Method: {selectedProvider.authLabel}
              </p>
              <p className="text-xs text-slate-600">{selectedProvider.setupSummary}</p>
            </div>

            {selectedProvider.callbackPath && (
              <div>
                <p className="text-xs font-medium text-slate-700 mb-1">Exact Callback URL to Register</p>
                <p className="font-mono text-xs bg-slate-100 border border-slate-200 rounded-md p-2.5 break-all text-slate-800">
                  {(runtime?.appBaseUrl || window.location.origin) + selectedProvider.callbackPath}
                </p>
              </div>
            )}

            <div>
              <p className="text-xs font-medium text-slate-700 mb-1">Required Render Environment Variables (Server-Side Only)</p>
              <p className="font-mono text-xs text-slate-700">{selectedProvider.envKeys.join(', ')}</p>
              <p className="text-xs text-slate-500 mt-1">
                Runtime status: {selectedProvider.envConfigured ? 'Credentials detected on server' : 'Not configured — running in Demo mode'}
              </p>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-700 mb-1">Requested Permissions / Scopes</p>
              <p className="font-mono text-xs text-slate-600 leading-relaxed">
                {selectedProvider.requiredScopes.join(' · ')}
              </p>
            </div>

            {data.projects.length > 0 && (
              <div>
                <p className="text-xs font-medium text-slate-700 mb-1">Allowed Projects</p>
                <div className="grid grid-cols-2 gap-2 border border-slate-200 rounded-md p-2.5 max-h-32 overflow-y-auto">
                  {data.projects.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={selectedProjectIds.includes(p.id)}
                        onChange={() =>
                          setSelectedProjectIds((prev) =>
                            prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id],
                          )
                        }
                      />
                      <span className="truncate">{p.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {actionError && (
              <p role="alert" className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-md p-3">
                {actionError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
              <a
                href={selectedProvider.officialDocsUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                Open Provider Developer Docs
              </a>
              <div className="flex gap-2">
                <button type="button" onClick={() => setSelectedProvider(null)} className={secondaryBtnCls}>
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConfirmDemoConnect}
                  className={primaryBtnCls}
                >
                  {busy ? 'Saving…' : 'Enable Demo Connection'}
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

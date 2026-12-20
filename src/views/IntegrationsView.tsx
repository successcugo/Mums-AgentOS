import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  PageHeader,
  Panel,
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
import {
  CONNECTION_STATUS_LABELS,
  type ConnectionStatus,
  type EnterpriseSnapshot,
  type ProviderCatalogEntry,
  type RuntimeInfo,
} from '../types';
import { upsertConnector, updateRecord, logAuditEvent } from '../lib/dataService';
import { formatFirestoreErrorMessage } from '../firebase';
import { formatTimestamp } from '../lib/hash';

interface LiveStatusItem {
  envConfigured: boolean;
  connected: boolean;
  configuredFields: string[];
  clientIdPreview: string | null;
  storeUrl: string | null;
  accountLabel: string | null;
  lastVerifiedAt: string | null;
  callbackUrl: string | null;
}

export function IntegrationsView({
  uid,
  workspaceId,
  data,
  providers,
  runtime,
  getIdToken,
  onReload,
  onEnsureWorkspace,
}: {
  uid: string;
  workspaceId: string;
  data: EnterpriseSnapshot;
  providers: ProviderCatalogEntry[];
  runtime: RuntimeInfo | null;
  getIdToken: () => Promise<string>;
  onReload: () => Promise<void>;
  onEnsureWorkspace?: () => Promise<string>;
}) {
  const [selectedProvider, setSelectedProvider] = useState<ProviderCatalogEntry | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [liveStatuses, setLiveStatuses] = useState<Record<string, LiveStatusItem>>({});

  // Per-provider credential form fields (saved encrypted to users/{uid}/credentials/{providerId})
  const [credForm, setCredForm] = useState({
    clientId: '',
    clientSecret: '',
    apiKey: '',
    storeUrl: '',
    consumerKey: '',
    consumerSecret: '',
  });

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const activeOAuthProviderRef = useRef<ProviderCatalogEntry | null>(null);

  const authHeaders = useCallback(async () => {
    const token = await getIdToken();
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  }, [getIdToken]);

  const fetchLiveStatuses = useCallback(async () => {
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/integrations/status', { headers });
      if (resp.ok) {
        const json = (await resp.json()) as { statuses?: Record<string, LiveStatusItem> };
        if (json.statuses) setLiveStatuses(json.statuses);
      }
    } catch {
      // Ignore transient network errors
    }
  }, [authHeaders]);

  useEffect(() => {
    void fetchLiveStatuses();
    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, [fetchLiveStatuses, uid]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (!event.data || typeof event.data !== 'object') return;

      const msgType = (event.data as { type?: string; error?: string }).type;
      if (msgType !== 'OAUTH_AUTH_SUCCESS' && msgType !== 'OAUTH_AUTH_ERROR') return;

      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      popupRef.current = null;
      setBusy(false);

      const provider = activeOAuthProviderRef.current;
      activeOAuthProviderRef.current = null;

      if (msgType === 'OAUTH_AUTH_ERROR') {
        setActionError((event.data as { error?: string }).error || 'OAuth authorization failed.');
        return;
      }

      if (provider) {
        try {
          const targetWorkspaceId = workspaceId || (onEnsureWorkspace ? await onEnsureWorkspace() : '');
          const headers = await authHeaders();
          const statusRes = await fetch('/api/integrations/status', { headers });
          const statusJson = statusRes.ok
            ? ((await statusRes.json()) as { statuses?: Record<string, LiveStatusItem> })
            : {};
          if (statusJson.statuses) setLiveStatuses(statusJson.statuses);
          const item = statusJson.statuses?.[provider.providerId];
          if (targetWorkspaceId) {
            await upsertConnector({
              uid,
              workspaceId: targetWorkspaceId,
              providerId: provider.providerId,
              providerName: provider.providerName,
              authMethod: provider.authMethod,
              status: 'connected',
              accountLabel: item?.accountLabel || `${provider.providerName} account`,
              scopes: provider.requiredScopes,
              projectIds: selectedProjectIds,
            });
            await logAuditEvent({
              ownerId: uid,
              workspaceId: targetWorkspaceId,
              actor: 'Owner',
              action: `connector.${provider.providerId}.oauth_connect`,
              domain: 'Integrations',
              riskLevel: 2,
              outcome: 'allowed',
              details: `Authorized live OAuth connection for ${provider.providerName} in user Firestore vault.`,
            });
          }
          setActionSuccess(`${provider.providerName} connected and encrypted in your Firestore vault.`);
          setSelectedProvider(null);
          await onReload();
        } catch (err) {
          setActionError(formatFirestoreErrorMessage(err));
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [uid, workspaceId, selectedProjectIds, onReload, onEnsureWorkspace, authHeaders]);

  const getConn = (providerId: string) =>
    data.connectors.find((c) => c.providerId === providerId);

  const openConnect = (entry: ProviderCatalogEntry) => {
    setActionError(null);
    setActionSuccess(null);
    const existing = getConn(entry.providerId);
    const live = liveStatuses[entry.providerId];
    setSelectedProjectIds(existing?.projectIds || []);
    setCredForm({
      clientId: '',
      clientSecret: '',
      apiKey: '',
      storeUrl: live?.storeUrl || '',
      consumerKey: '',
      consumerSecret: '',
    });
    setSelectedProvider(entry);
  };

  const handleSaveCredentials = async () => {
    if (!selectedProvider) return;
    setBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const headers = await authHeaders();
      const body: Record<string, string> = {};
      if (selectedProvider.supportsDirectOAuth) {
        if (credForm.clientId.trim()) body.clientId = credForm.clientId.trim();
        if (credForm.clientSecret.trim()) body.clientSecret = credForm.clientSecret.trim();
      } else if (selectedProvider.providerId === 'woocommerce') {
        if (credForm.storeUrl.trim()) body.storeUrl = credForm.storeUrl.trim();
        if (credForm.consumerKey.trim()) body.consumerKey = credForm.consumerKey.trim();
        if (credForm.consumerSecret.trim()) body.consumerSecret = credForm.consumerSecret.trim();
      } else {
        if (credForm.apiKey.trim()) body.apiKey = credForm.apiKey.trim();
      }

      if (Object.keys(body).length === 0) {
        setActionError('Enter at least one credential field to save.');
        setBusy(false);
        return;
      }

      const resp = await fetch(`/api/vault/credentials/${encodeURIComponent(selectedProvider.providerId)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(body),
      });
      const json = (await resp.json()) as { ok?: boolean; message?: string };
      if (!resp.ok || !json.ok) {
        setActionError(json.message || 'Unable to save credentials to Firestore.');
        setBusy(false);
        return;
      }

      setCredForm({
        clientId: '',
        clientSecret: '',
        apiKey: '',
        storeUrl: body.storeUrl || credForm.storeUrl,
        consumerKey: '',
        consumerSecret: '',
      });
      await fetchLiveStatuses();
      setActionSuccess(
        selectedProvider.supportsDirectOAuth
          ? `Saved ${selectedProvider.providerName} credentials encrypted to your Firestore account. You can now click Authorize with OAuth.`
          : `Saved ${selectedProvider.providerName} credentials encrypted to your Firestore account. Click Test Live Connection to verify.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save credentials.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCredentials = async (entry: ProviderCatalogEntry) => {
    setBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/vault/credentials/${encodeURIComponent(entry.providerId)}`, {
        method: 'DELETE',
        headers,
      });
      if (!resp.ok) {
        setActionError('Failed to delete saved credentials from Firestore.');
        return;
      }
      const existing = getConn(entry.providerId);
      if (existing) {
        await updateRecord('connectors', existing.id, {
          status: 'revoked',
          lastVerifiedAt: new Date().toISOString(),
        });
      }
      setActionSuccess(`Deleted ${entry.providerName} credentials from your Firestore vault.`);
      await fetchLiveStatuses();
      await onReload();
    } catch (err) {
      setActionError(formatFirestoreErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStartOAuth = async () => {
    if (!selectedProvider) return;
    setBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/integrations/oauth/${encodeURIComponent(selectedProvider.providerId)}/start`, {
        method: 'POST',
        headers,
      });
      const json = (await resp.json()) as {
        ready?: boolean;
        url?: string;
        message?: string;
      };
      if (!resp.ok || !json.url) {
        setActionError(
          json.message ||
            `Save your ${selectedProvider.providerName} Client ID and Client Secret first.`,
        );
        setBusy(false);
        return;
      }

      activeOAuthProviderRef.current = selectedProvider;
      const popup = window.open(
        json.url,
        'oauth_popup',
        'width=600,height=700,menubar=no,toolbar=no,status=no',
      );
      if (!popup) {
        activeOAuthProviderRef.current = null;
        setBusy(false);
        setActionError('Popup was blocked by your browser. Please allow popups for this site and retry.');
        return;
      }
      popupRef.current = popup;
      pollTimerRef.current = window.setInterval(() => {
        if (popupRef.current && popupRef.current.closed) {
          if (pollTimerRef.current) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          popupRef.current = null;
          activeOAuthProviderRef.current = null;
          setBusy(false);
          void fetchLiveStatuses();
        }
      }, 500);
    } catch (err) {
      setBusy(false);
      setActionError(err instanceof Error ? err.message : 'Unable to start OAuth flow.');
    }
  };

  const handleTestLiveConnection = async (entry: ProviderCatalogEntry) => {
    setBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const targetWorkspaceId = workspaceId || (onEnsureWorkspace ? await onEnsureWorkspace() : '');
      const headers = await authHeaders();
      const resp = await fetch(`/api/integrations/${encodeURIComponent(entry.providerId)}/test`, {
        method: 'POST',
        headers,
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        accountLabel?: string;
        message?: string;
      };
      if (!resp.ok || !json.ok) {
        setActionError(json.message || `${entry.providerName} verification failed.`);
        return;
      }
      if (targetWorkspaceId) {
        await upsertConnector({
          uid,
          workspaceId: targetWorkspaceId,
          providerId: entry.providerId,
          providerName: entry.providerName,
          authMethod: entry.authMethod,
          status: 'connected',
          accountLabel: json.accountLabel || `${entry.providerName} (verified)`,
          scopes: entry.requiredScopes,
          projectIds: selectedProjectIds,
        });
        await logAuditEvent({
          ownerId: uid,
          workspaceId: targetWorkspaceId,
          actor: 'Owner',
          action: `connector.${entry.providerId}.verify_live`,
          domain: 'Integrations',
          riskLevel: 1,
          outcome: 'allowed',
          details: json.message || `Verified live connection for ${entry.providerName}.`,
        });
      }
      setActionSuccess(json.message || `${entry.providerName} verified successfully.`);
      await fetchLiveStatuses();
      await onReload();
    } catch (err) {
      setActionError(formatFirestoreErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async (entry: ProviderCatalogEntry) => {
    setActionError(null);
    setActionSuccess(null);
    try {
      const headers = await authHeaders();
      await fetch(`/api/integrations/${encodeURIComponent(entry.providerId)}/disconnect`, {
        method: 'POST',
        headers,
      });
      const existing = getConn(entry.providerId);
      if (existing) {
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
          details: `Disconnected ${entry.providerName} OAuth tokens from user Firestore vault.`,
        });
      }
      setActionSuccess(`${entry.providerName} disconnected (your Client ID/Secret remain saved).`);
      await fetchLiveStatuses();
      await onReload();
    } catch (err) {
      setActionError(formatFirestoreErrorMessage(err));
    }
  };

  const selectedLive = selectedProvider ? liveStatuses[selectedProvider.providerId] : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Integrations"
        subtitle="Store your own OAuth Client IDs, Secrets, API keys, and connected tokens privately in Firestore under your user account. Every user connects their own independent accounts."
      />

      {actionError && !selectedProvider && (
        <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
          {actionError}
        </div>
      )}

      {actionSuccess && !selectedProvider && (
        <div role="status" className="p-3.5 bg-teal-50 border border-teal-200 rounded-md text-xs text-teal-900">
          {actionSuccess}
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
            const live = liveStatuses[entry.providerId];
            const credsSaved = Boolean(live?.envConfigured);
            const isConnected = Boolean(live?.connected);

            let displayStatus: ConnectionStatus = 'not_configured';
            if (isConnected) {
              displayStatus = 'connected';
            } else if (credsSaved) {
              displayStatus = 'awaiting_auth';
            } else if (conn?.status === 'revoked') {
              displayStatus = 'revoked';
            }

            const accountLabel = live?.accountLabel || conn?.accountLabel;
            const lastVerified = live?.lastVerifiedAt || conn?.lastVerifiedAt;

            return (
              <Panel
                key={entry.providerId}
                className="flex flex-col"
                title={entry.providerName}
                description={entry.authLabel}
                action={
                  <StatusText tone={statusTone(displayStatus)}>
                    {CONNECTION_STATUS_LABELS[displayStatus] || displayStatus}
                  </StatusText>
                }
              >
                <div className="flex flex-col h-full justify-between space-y-4">
                  <div className="space-y-3 text-xs text-slate-600">
                    <MetaRow
                      items={[
                        entry.category,
                        entry.supportsDirectOAuth ? 'OAuth popup' : 'API key',
                        credsSaved ? 'Saved in Firestore' : 'Not configured',
                      ]}
                    />
                    <ul className="space-y-1 text-slate-700">
                      {entry.capabilities.map((cap) => (
                        <li key={cap}>— {cap}</li>
                      ))}
                    </ul>
                    {accountLabel && (
                      <p className="text-slate-600 pt-2 border-t border-slate-100">
                        {accountLabel}
                        {lastVerified ? ` · Checked ${formatTimestamp(lastVerified)}` : ''}
                      </p>
                    )}
                    <p className="text-slate-500">{entry.billingNote}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => openConnect(entry)}
                      className={primaryBtnCls}
                    >
                      {isConnected ? 'Manage Account' : credsSaved ? 'Authorize / Edit' : 'Configure & Connect'}
                    </button>
                    {isConnected && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleTestLiveConnection(entry)}
                          className={secondaryBtnCls}
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDisconnect(entry)}
                          className={dangerBtnCls}
                        >
                          Disconnect
                        </button>
                      </>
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
        title={selectedProvider ? `Configure ${selectedProvider.providerName}` : ''}
        onClose={() => {
          setSelectedProvider(null);
          setActionError(null);
          setActionSuccess(null);
        }}
      >
        {selectedProvider && (
          <div className="space-y-4 text-sm">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1">
              <p className="text-xs font-medium text-slate-800">
                {selectedProvider.authLabel} · Stored encrypted in your Firestore account
              </p>
              <p className="text-xs text-slate-600">{selectedProvider.setupSummary}</p>
            </div>

            {selectedProvider.callbackPath && (
              <div>
                <p className="text-xs font-medium text-slate-700 mb-1">Exact Callback URL to Register</p>
                <p className="font-mono text-xs bg-slate-100 border border-slate-200 rounded-md p-2.5 break-all text-slate-800">
                  {selectedLive?.callbackUrl ||
                    (runtime?.appBaseUrl || window.location.origin) + selectedProvider.callbackPath}
                </p>
              </div>
            )}

            {/* Editable per-user credentials form */}
            <div className="space-y-3 p-3.5 border border-slate-200 rounded-md bg-white">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900">Your Account Credentials (Firestore Vault)</p>
                {selectedLive?.configuredFields && selectedLive.configuredFields.length > 0 && (
                  <span className="text-xs text-teal-700 font-medium">
                    Saved: {selectedLive.configuredFields.join(', ')}
                  </span>
                )}
              </div>

              {selectedProvider.supportsDirectOAuth && (
                <>
                  <div>
                    <label className={labelCls}>
                      OAuth Client ID {selectedLive?.clientIdPreview ? `(saved: ${selectedLive.clientIdPreview})` : ''}
                    </label>
                    <input
                      className={inputCls}
                      placeholder="Paste Client ID (leave blank to keep existing)"
                      value={credForm.clientId}
                      onChange={(e) => setCredForm({ ...credForm, clientId: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      OAuth Client Secret {selectedLive?.configuredFields.includes('clientSecret') ? '(saved & encrypted)' : ''}
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      className={inputCls}
                      placeholder="Paste Client Secret (leave blank to keep existing)"
                      value={credForm.clientSecret}
                      onChange={(e) => setCredForm({ ...credForm, clientSecret: e.target.value })}
                    />
                  </div>
                </>
              )}

              {!selectedProvider.supportsDirectOAuth && selectedProvider.providerId === 'woocommerce' && (
                <>
                  <div>
                    <label className={labelCls}>WooCommerce Store URL (HTTPS)</label>
                    <input
                      className={inputCls}
                      placeholder="https://yourstore.com"
                      value={credForm.storeUrl}
                      onChange={(e) => setCredForm({ ...credForm, storeUrl: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      Consumer Key {selectedLive?.configuredFields.includes('consumerKey') ? '(saved & encrypted)' : ''}
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      className={inputCls}
                      placeholder="ck_... (leave blank to keep existing)"
                      value={credForm.consumerKey}
                      onChange={(e) => setCredForm({ ...credForm, consumerKey: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>
                      Consumer Secret {selectedLive?.configuredFields.includes('consumerSecret') ? '(saved & encrypted)' : ''}
                    </label>
                    <input
                      type="password"
                      autoComplete="off"
                      className={inputCls}
                      placeholder="cs_... (leave blank to keep existing)"
                      value={credForm.consumerSecret}
                      onChange={(e) => setCredForm({ ...credForm, consumerSecret: e.target.value })}
                    />
                  </div>
                </>
              )}

              {!selectedProvider.supportsDirectOAuth && selectedProvider.providerId !== 'woocommerce' && (
                <div>
                  <label className={labelCls}>
                    {selectedProvider.providerName} API / Secret Key{' '}
                    {selectedLive?.configuredFields.includes('apiKey') ? '(saved & encrypted)' : ''}
                  </label>
                  <input
                    type="password"
                    autoComplete="off"
                    className={inputCls}
                    placeholder="Paste API key (leave blank to keep existing)"
                    value={credForm.apiKey}
                    onChange={(e) => setCredForm({ ...credForm, apiKey: e.target.value })}
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveCredentials}
                  className={primaryBtnCls}
                >
                  {busy ? 'Saving…' : 'Save to Firestore'}
                </button>
                {selectedLive?.configuredFields && selectedLive.configuredFields.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDeleteCredentials(selectedProvider)}
                    className={dangerBtnCls}
                  >
                    Delete Saved Keys
                  </button>
                )}
              </div>
            </div>

            {data.projects.length > 0 && (
              <div>
                <p className="text-xs font-medium text-slate-700 mb-1">Allowed Projects</p>
                <div className="grid grid-cols-2 gap-2 border border-slate-200 rounded-md p-2.5 max-h-28 overflow-y-auto">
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

            {actionSuccess && (
              <p role="status" className="text-xs text-teal-900 bg-teal-50 border border-teal-200 rounded-md p-3">
                {actionSuccess}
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
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedProvider(null)}
                  className={secondaryBtnCls}
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleTestLiveConnection(selectedProvider)}
                  className={secondaryBtnCls}
                >
                  {busy ? 'Checking…' : 'Test Live Connection'}
                </button>
                {selectedProvider.supportsDirectOAuth && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleStartOAuth}
                    className={primaryBtnCls}
                  >
                    {busy ? 'Waiting for popup…' : 'Authorize with OAuth'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

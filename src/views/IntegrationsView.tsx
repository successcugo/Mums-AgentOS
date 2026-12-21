import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  ExternalLink,
  FileText,
  GitBranch,
  Globe,
  HardDrive,
  Mail,
  MessageSquare,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Trash2,
  Video,
  BookOpen,
} from 'lucide-react';
import {
  Modal,
  inputCls,
  labelCls,
  primaryBtnCls,
  secondaryBtnCls,
  dangerBtnCls,
} from '../components/UiPrimitives';
import {
  type EnterpriseSnapshot,
  type ProviderCatalogEntry,
  type RuntimeInfo,
} from '../types';
import { upsertConnector, updateRecord, logAuditEvent } from '../lib/dataService';
import {
  clearWorkspaceAccessToken,
  connectGoogleWorkspace,
  formatFirestoreErrorMessage,
  getWorkspaceAccessToken,
  getWorkspaceAccountEmail,
  GOOGLE_WORKSPACE_SCOPES,
} from '../firebase';
import {
  createCalendarEvent,
  deleteCalendarEvent,
  fetchCalendarEvents,
  fetchDriveFiles,
  fetchGmailMessages,
  WorkspaceAuthError,
  type CalendarEventItem,
  type DriveFileItem,
  type GmailMessageItem,
} from '../lib/googleWorkspace';

type GoogleAppId = 'drive' | 'docs' | 'calendar' | 'gmail';

interface GoogleAppEntry {
  id: GoogleAppId;
  name: string;
  description: string;
  iconBg: string;
  iconColor: string;
  Icon: React.ComponentType<{ className?: string }>;
}

const GOOGLE_APPS: GoogleAppEntry[] = [
  {
    id: 'drive',
    name: 'Google Drive',
    description: 'Browse and search your Drive files',
    iconBg: 'bg-sky-50 border-sky-200',
    iconColor: 'text-sky-600',
    Icon: HardDrive,
  },
  {
    id: 'docs',
    name: 'Google Docs',
    description: 'View and search your documents',
    iconBg: 'bg-indigo-50 border-indigo-200',
    iconColor: 'text-indigo-600',
    Icon: FileText,
  },
  {
    id: 'calendar',
    name: 'Google Calendar',
    description: 'View and manage your calendar events',
    iconBg: 'bg-blue-50 border-blue-200',
    iconColor: 'text-blue-600',
    Icon: Calendar,
  },
  {
    id: 'gmail',
    name: 'Gmail',
    description: 'Read and search recent inbox messages',
    iconBg: 'bg-rose-50 border-rose-200',
    iconColor: 'text-rose-600',
    Icon: Mail,
  },
];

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

const PROVIDER_ICONS: Record<string, { bg: string; color: string; Icon: React.ComponentType<{ className?: string }> }> = {
  github: { bg: 'bg-slate-900 border-slate-800', color: 'text-white', Icon: GitBranch },
  youtube: { bg: 'bg-red-50 border-red-200', color: 'text-red-600', Icon: Video },
  wordpress: { bg: 'bg-sky-50 border-sky-200', color: 'text-sky-700', Icon: Globe },
  notion: { bg: 'bg-slate-100 border-slate-200', color: 'text-slate-900', Icon: BookOpen },
  slack: { bg: 'bg-purple-50 border-purple-200', color: 'text-purple-700', Icon: MessageSquare },
  woocommerce: { bg: 'bg-violet-50 border-violet-200', color: 'text-violet-700', Icon: ShoppingBag },
  brevo: { bg: 'bg-emerald-50 border-emerald-200', color: 'text-emerald-700', Icon: Send },
  paystack: { bg: 'bg-teal-50 border-teal-200', color: 'text-teal-700', Icon: CreditCard },
};

const OAUTH_SETUP_HINTS: Record<string, { label: string; formatHint: string; consoleUrl: string }> = {
  youtube: {
    label: 'Google Cloud Console → Credentials',
    formatHint: 'Must end with .apps.googleusercontent.com',
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
  },
  wordpress: {
    label: 'WordPress.com Developer Apps',
    formatHint: 'Numeric App ID (digits only, e.g. 123456).',
    consoleUrl: 'https://developer.wordpress.com/apps/',
  },
  github: {
    label: 'GitHub → Settings → Developer settings → OAuth Apps',
    formatHint: 'Paste the OAuth App Client ID.',
    consoleUrl: 'https://github.com/settings/developers',
  },
  notion: {
    label: 'Notion → My Integrations',
    formatHint: 'Paste the OAuth Client ID from a Public integration.',
    consoleUrl: 'https://www.notion.so/my-integrations',
  },
  slack: {
    label: 'Slack API → Basic Information',
    formatHint: 'Paste the numeric Client ID.',
    consoleUrl: 'https://api.slack.com/apps',
  },
};

const SHORT_PROVIDER_DESC: Record<string, string> = {
  github: 'Sync repos, issues, and deploy workflows',
  youtube: 'Browse channel videos and analytics',
  wordpress: 'Publish and manage blog posts & drafts',
  woocommerce: 'Manage products and order summaries',
  brevo: 'Draft email campaigns and contacts',
  paystack: 'Verify payments and settlement status',
  notion: 'Search workspace docs and knowledge pages',
  slack: 'Send notifications and task updates',
};

type PendingWorkspaceAction =
  | { kind: 'create_event'; summary: string; startIso: string; endIso: string; description: string }
  | { kind: 'delete_event'; eventId: string; summary: string };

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
  const [searchQuery, setSearchQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [liveStatuses, setLiveStatuses] = useState<Record<string, LiveStatusItem>>({});

  // One-tap Google Workspace live state (token kept strictly in memory in firebase.ts)
  const [workspaceToken, setWorkspaceToken] = useState<string | null>(() => getWorkspaceAccessToken());
  const [workspaceEmail, setWorkspaceEmail] = useState<string | null>(() => getWorkspaceAccountEmail());
  const [activeGoogleApp, setActiveGoogleApp] = useState<GoogleAppId | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [docsFiles, setDocsFiles] = useState<DriveFileItem[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventItem[]>([]);
  const [gmailMessages, setGmailMessages] = useState<GmailMessageItem[]>([]);

  // Calendar event creation form + mandatory confirmation dialog
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventDate, setNewEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newEventTime, setNewEventTime] = useState('10:00');
  const [newEventDesc, setNewEventDesc] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingWorkspaceAction | null>(null);

  // Non-Google provider configuration modal
  const [selectedProvider, setSelectedProvider] = useState<ProviderCatalogEntry | null>(null);
  const [showOwnerSetup, setShowOwnerSetup] = useState(false);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [wpMode, setWpMode] = useState<'self_hosted' | 'wpcom_oauth'>('self_hosted');
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [credForm, setCredForm] = useState({
    clientId: '',
    clientSecret: '',
    apiKey: '',
    storeUrl: '',
    consumerKey: '',
    consumerSecret: '',
    wpSiteUrl: '',
    wpUsername: '',
    wpAppPassword: '',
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
    setWorkspaceToken(getWorkspaceAccessToken());
    setWorkspaceEmail(getWorkspaceAccountEmail());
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
      setBusyAppId(null);

      const provider = activeOAuthProviderRef.current;
      activeOAuthProviderRef.current = null;

      if (msgType === 'OAUTH_AUTH_ERROR') {
        setActionError((event.data as { error?: string }).error || 'Connection was cancelled or failed.');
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
              details: `Connected ${provider.providerName}.`,
            });
          }
          setActionSuccess(`${provider.providerName} is now connected.`);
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

  const getConn = useCallback(
    (providerId: string) => data.connectors.find((c) => c.providerId === providerId),
    [data.connectors],
  );

  const googleConn = getConn('google_workspace');
  const isGoogleConnected = Boolean(workspaceToken);
  const wasGooglePreviouslyLinked = Boolean(googleConn && googleConn.status === 'connected');

  const loadGoogleAppData = useCallback(async (appId: GoogleAppId, tokenOverride?: string) => {
    const token = tokenOverride || getWorkspaceAccessToken();
    if (!token) {
      setGoogleError('Tap Reconnect Google to browse your live data.');
      return;
    }
    setGoogleLoading(true);
    setGoogleError(null);
    try {
      if (appId === 'drive') {
        setDriveFiles(await fetchDriveFiles(token, false));
      } else if (appId === 'docs') {
        setDocsFiles(await fetchDriveFiles(token, true));
      } else if (appId === 'calendar') {
        setCalendarEvents(await fetchCalendarEvents(token));
      } else if (appId === 'gmail') {
        setGmailMessages(await fetchGmailMessages(token));
      }
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearWorkspaceAccessToken();
        setWorkspaceToken(null);
      }
      setGoogleError(err instanceof Error ? err.message : 'Unable to load live Google data.');
    } finally {
      setGoogleLoading(false);
    }
  }, []);

  const handleOneTapGoogleConnect = async (openAfterApp?: GoogleAppId) => {
    setBusyAppId(openAfterApp || 'google_workspace');
    setActionError(null);
    setActionSuccess(null);
    setGoogleError(null);
    try {
      const { accessToken, accountEmail } = await connectGoogleWorkspace();
      setWorkspaceToken(accessToken);
      setWorkspaceEmail(accountEmail);

      const targetWorkspaceId = workspaceId || (onEnsureWorkspace ? await onEnsureWorkspace() : '');
      if (targetWorkspaceId) {
        await upsertConnector({
          uid,
          workspaceId: targetWorkspaceId,
          providerId: 'google_workspace',
          providerName: 'Google Workspace',
          authMethod: 'oauth2_pkce',
          status: 'connected',
          accountLabel: accountEmail,
          scopes: [...GOOGLE_WORKSPACE_SCOPES],
          projectIds: googleConn?.projectIds || [],
        });
        await logAuditEvent({
          ownerId: uid,
          workspaceId: targetWorkspaceId,
          actor: 'Owner',
          action: 'connector.google_workspace.one_tap_connect',
          domain: 'Integrations',
          riskLevel: 1,
          outcome: 'allowed',
          details: `Connected Google Drive, Docs, Calendar, and Gmail for ${accountEmail}.`,
        });
        await onReload();
      }
      setActionSuccess(`Connected Google Drive, Docs, Calendar, and Gmail (${accountEmail}).`);
      if (openAfterApp) {
        setActiveGoogleApp(openAfterApp);
        await loadGoogleAppData(openAfterApp, accessToken);
      }
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user') {
        setActionError('Google window was closed before connecting. Tap Connect again when ready.');
      } else if (code === 'auth/popup-blocked') {
        setActionError('Pop-up was blocked by your browser. Allow pop-ups for this site and try again.');
      } else {
        setActionError(err instanceof Error ? err.message : 'Unable to connect Google right now.');
      }
    } finally {
      setBusyAppId(null);
    }
  };

  const handleOpenGoogleApp = async (appId: GoogleAppId) => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      await handleOneTapGoogleConnect(appId);
      return;
    }
    setActiveGoogleApp(appId);
    await loadGoogleAppData(appId, token);
  };

  const handleDisconnectGoogle = async () => {
    clearWorkspaceAccessToken();
    setWorkspaceToken(null);
    setWorkspaceEmail(null);
    setActiveGoogleApp(null);
    setDriveFiles([]);
    setDocsFiles([]);
    setCalendarEvents([]);
    setGmailMessages([]);
    if (googleConn) {
      try {
        await updateRecord('connectors', googleConn.id, {
          status: 'revoked',
          lastVerifiedAt: new Date().toISOString(),
        });
        await onReload();
      } catch {
        // non-blocking
      }
    }
    setActionSuccess('Disconnected Google Workspace from this session.');
  };

  const handleRequestCreateEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEventTitle.trim() || !newEventDate || !newEventTime) return;
    const start = new Date(`${newEventDate}T${newEventTime}:00`);
    if (Number.isNaN(start.getTime())) {
      setGoogleError('Choose a valid date and time.');
      return;
    }
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    setPendingAction({
      kind: 'create_event',
      summary: newEventTitle.trim(),
      startIso: start.toISOString(),
      endIso: end.toISOString(),
      description: newEventDesc.trim(),
    });
  };

  const handleConfirmPendingAction = async () => {
    if (!pendingAction) return;
    const token = getWorkspaceAccessToken();
    if (!token) {
      setPendingAction(null);
      setGoogleError('Your Google session expired. Tap Reconnect Google.');
      return;
    }
    setGoogleLoading(true);
    setGoogleError(null);
    const action = pendingAction;
    setPendingAction(null);
    try {
      if (action.kind === 'create_event') {
        await createCalendarEvent(token, {
          summary: action.summary,
          startIso: action.startIso,
          endIso: action.endIso,
          description: action.description,
        });
        setNewEventTitle('');
        setNewEventDesc('');
        setActionSuccess(`Created calendar event "${action.summary}".`);
      } else if (action.kind === 'delete_event') {
        await deleteCalendarEvent(token, action.eventId);
        setActionSuccess(`Deleted calendar event "${action.summary}".`);
      }
      await loadGoogleAppData('calendar', token);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        clearWorkspaceAccessToken();
        setWorkspaceToken(null);
      }
      setGoogleError(err instanceof Error ? err.message : 'Calendar update failed.');
    } finally {
      setGoogleLoading(false);
    }
  };

  const openProviderModal = (entry: ProviderCatalogEntry) => {
    setActionError(null);
    setActionSuccess(null);
    setCopiedCallback(false);
    const existing = getConn(entry.providerId);
    const live = liveStatuses[entry.providerId];
    setSelectedProjectIds(existing?.projectIds || []);
    setShowOwnerSetup(false);
    if (entry.providerId === 'wordpress') {
      const fields = live?.configuredFields || [];
      const hasSelfHosted =
        fields.includes('wpAppPassword') || fields.includes('wpSiteUrl') || fields.includes('wpUsername');
      const hasOAuth = fields.includes('clientId') || fields.includes('clientSecret');
      setWpMode(hasSelfHosted || !hasOAuth ? 'self_hosted' : 'wpcom_oauth');
    }
    setCredForm({
      clientId: '',
      clientSecret: '',
      apiKey: '',
      storeUrl: live?.storeUrl || '',
      consumerKey: '',
      consumerSecret: '',
      wpSiteUrl: '',
      wpUsername: '',
      wpAppPassword: '',
    });
    setSelectedProvider(entry);
  };

  const handleCopyCallback = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCallback(true);
      window.setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      setCopiedCallback(false);
    }
  };

  const handleStartOAuthDirect = async (entry: ProviderCatalogEntry) => {
    setBusy(true);
    setBusyAppId(entry.providerId);
    setActionError(null);
    setActionSuccess(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/integrations/oauth/${encodeURIComponent(entry.providerId)}/start`, {
        method: 'POST',
        headers,
      });
      const json = (await resp.json()) as { ready?: boolean; url?: string; message?: string };
      if (!resp.ok || !json.url) {
        setActionError(json.message || `${entry.providerName} needs one-time app owner setup first.`);
        setBusy(false);
        setBusyAppId(null);
        return;
      }

      activeOAuthProviderRef.current = entry;
      const popup = window.open(
        json.url,
        'oauth_popup',
        'width=600,height=700,menubar=no,toolbar=no,status=no',
      );
      if (!popup) {
        activeOAuthProviderRef.current = null;
        setBusy(false);
        setBusyAppId(null);
        setActionError('Pop-up was blocked by your browser. Allow pop-ups for this site and try again.');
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
          setBusyAppId(null);
          void fetchLiveStatuses();
        }
      }, 500);
    } catch (err) {
      setBusy(false);
      setBusyAppId(null);
      setActionError(err instanceof Error ? err.message : 'Unable to connect right now.');
    }
  };

  const handleSaveCredentials = async () => {
    if (!selectedProvider) return;
    setBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const isWpSelfHosted = selectedProvider.providerId === 'wordpress' && wpMode === 'self_hosted';
      const headers = await authHeaders();
      const body: Record<string, string> = {};

      if (isWpSelfHosted) {
        const site = credForm.wpSiteUrl.trim();
        const user = credForm.wpUsername.trim();
        const pass = credForm.wpAppPassword.trim();
        if (site) {
          if (!/^https:\/\/.+/i.test(site)) {
            setActionError('WordPress Site URL must start with https:// (e.g. https://yourdomain.com).');
            setBusy(false);
            return;
          }
          body.wpSiteUrl = site;
        }
        if (user) body.wpUsername = user;
        if (pass) body.wpAppPassword = pass;
      } else if (selectedProvider.supportsDirectOAuth) {
        const cid = credForm.clientId.trim();
        const csec = credForm.clientSecret.trim();
        if (cid) {
          if (cid.includes('@')) {
            setActionError('Do not enter your email address as the App Client ID.');
            setBusy(false);
            return;
          }
          if (selectedProvider.providerId === 'youtube' && !cid.endsWith('.apps.googleusercontent.com')) {
            setActionError('YouTube Client ID must end with ".apps.googleusercontent.com".');
            setBusy(false);
            return;
          }
          if (selectedProvider.providerId === 'wordpress' && !/^\d+$/.test(cid)) {
            setActionError('WordPress.com App ID must be numeric (digits only).');
            setBusy(false);
            return;
          }
          body.clientId = cid;
        }
        if (csec) body.clientSecret = csec;
      } else if (selectedProvider.providerId === 'woocommerce') {
        if (credForm.storeUrl.trim()) body.storeUrl = credForm.storeUrl.trim();
        if (credForm.consumerKey.trim()) body.consumerKey = credForm.consumerKey.trim();
        if (credForm.consumerSecret.trim()) body.consumerSecret = credForm.consumerSecret.trim();
      } else {
        if (credForm.apiKey.trim()) body.apiKey = credForm.apiKey.trim();
      }

      if (Object.keys(body).length === 0) {
        setActionError('Enter at least one field to save.');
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
        setActionError(json.message || 'Unable to save.');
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
        wpSiteUrl: body.wpSiteUrl || credForm.wpSiteUrl,
        wpUsername: body.wpUsername || credForm.wpUsername,
        wpAppPassword: '',
      });
      await fetchLiveStatuses();
      setActionSuccess(
        selectedProvider.supportsDirectOAuth && !isWpSelfHosted
          ? `Saved. You can now tap Connect ${selectedProvider.providerName}.`
          : `Saved. Tap Test Connection to finish.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save.');
    } finally {
      setBusy(false);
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
      const json = (await resp.json()) as { ok?: boolean; accountLabel?: string; message?: string };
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
          accountLabel: json.accountLabel || entry.providerName,
          scopes: entry.requiredScopes,
          projectIds: selectedProjectIds,
        });
      }
      setActionSuccess(json.message || `${entry.providerName} is connected.`);
      await fetchLiveStatuses();
      await onReload();
    } catch (err) {
      setActionError(formatFirestoreErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectProvider = async (entry: ProviderCatalogEntry) => {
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
      }
      setActionSuccess(`${entry.providerName} disconnected.`);
      setSelectedProvider(null);
      await fetchLiveStatuses();
      await onReload();
    } catch (err) {
      setActionError(formatFirestoreErrorMessage(err));
    }
  };

  const handleDeleteCredentials = async (entry: ProviderCatalogEntry) => {
    setBusy(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const headers = await authHeaders();
      await fetch(`/api/vault/credentials/${encodeURIComponent(entry.providerId)}`, {
        method: 'DELETE',
        headers,
      });
      const existing = getConn(entry.providerId);
      if (existing) {
        await updateRecord('connectors', existing.id, {
          status: 'revoked',
          lastVerifiedAt: new Date().toISOString(),
        });
      }
      setActionSuccess(`Removed saved settings for ${entry.providerName}.`);
      await fetchLiveStatuses();
      await onReload();
    } catch (err) {
      setActionError(formatFirestoreErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const query = searchQuery.trim().toLowerCase();

  const filteredGoogleApps = useMemo(
    () =>
      GOOGLE_APPS.filter(
        (app) => !query || app.name.toLowerCase().includes(query) || app.description.toLowerCase().includes(query),
      ),
    [query],
  );

  const filteredOtherProviders = useMemo(
    () =>
      providers
        .filter((p) => p.providerId !== 'google_workspace')
        .filter((p) => {
          if (!query) return true;
          const desc = SHORT_PROVIDER_DESC[p.providerId] || p.category;
          return p.providerName.toLowerCase().includes(query) || desc.toLowerCase().includes(query);
        }),
    [providers, query],
  );

  const selectedLive = selectedProvider ? liveStatuses[selectedProvider.providerId] : undefined;
  const isSelectedWpSelfHosted = selectedProvider?.providerId === 'wordpress' && wpMode === 'self_hosted';
  const selectedOAuthHint = selectedProvider ? OAUTH_SETUP_HINTS[selectedProvider.providerId] : undefined;
  const selectedCallbackUrl =
    selectedProvider && selectedProvider.callbackPath
      ? selectedLive?.callbackUrl || (runtime?.appBaseUrl || window.location.origin) + selectedProvider.callbackPath
      : '';

  const activeGoogleMeta = GOOGLE_APPS.find((g) => g.id === activeGoogleApp) || null;

  return (
    <div className="space-y-8 max-w-5xl">
      {/* Header + Search bar matching ChatGPT Plugins simplicity */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Integrations</h1>
          <p className="text-sm text-slate-600 mt-1">
            Tap any Google app to connect in one click and view live data with your permission.
          </p>
        </div>
        <div className="relative w-full sm:w-64 shrink-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search apps"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-full text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
          />
        </div>
      </div>

      {actionError && !selectedProvider && !activeGoogleApp && (
        <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {actionError}
        </div>
      )}

      {actionSuccess && !selectedProvider && !activeGoogleApp && (
        <div role="status" className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900">
          {actionSuccess}
        </div>
      )}

      {/* Section 1: One-Tap Google Workspace */}
      {filteredGoogleApps.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Popular · Google Workspace</h2>
            <div className="flex items-center gap-3 text-xs">
              {isGoogleConnected ? (
                <>
                  <span className="text-emerald-700 font-medium">
                    Connected as {workspaceEmail || googleConn?.accountLabel || 'Google account'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDisconnectGoogle()}
                    className="text-slate-500 hover:text-red-700 transition-colors"
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busyAppId !== null}
                  onClick={() => void handleOneTapGoogleConnect()}
                  className="text-teal-700 font-medium hover:underline disabled:opacity-50"
                >
                  {busyAppId === 'google_workspace'
                    ? 'Connecting…'
                    : wasGooglePreviouslyLinked
                      ? 'Reconnect all Google apps'
                      : 'Connect all in one click'}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredGoogleApps.map(({ id, name, description, iconBg, iconColor, Icon }) => {
              const isBusy = busyAppId === id || busyAppId === 'google_workspace';
              return (
                <div
                  key={id}
                  onClick={() => void handleOpenGoogleApp(id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void handleOpenGoogleApp(id);
                    }
                  }}
                  className="flex items-center justify-between gap-4 p-4 bg-white border border-slate-200 rounded-xl hover:border-slate-300 hover:bg-slate-50/70 transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconBg}`}>
                      <Icon className={`w-5 h-5 ${iconColor}`} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{name}</p>
                      <p className="text-xs text-slate-500 truncate mt-0.5">{description}</p>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {isBusy ? (
                      <span className="text-xs text-slate-500 font-medium">Connecting…</span>
                    ) : isGoogleConnected ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                        <Check className="w-3.5 h-3.5" />
                        Open
                      </span>
                    ) : (
                      <span
                        title={wasGooglePreviouslyLinked ? 'Reconnect' : 'Connect'}
                        className="w-8 h-8 rounded-full border border-slate-200 bg-white flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Section 2: More Apps */}
      {filteredOtherProviders.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">More Apps</h2>
            <span className="text-xs text-slate-500">Connect your publishing, store, and team tools</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredOtherProviders.map((entry) => {
              const live = liveStatuses[entry.providerId];
              const isConnected = Boolean(live?.connected);
              const isReadyForOneTap = entry.supportsDirectOAuth && Boolean(live?.envConfigured);
              const isBusy = busyAppId === entry.providerId;
              const iconCfg = PROVIDER_ICONS[entry.providerId] || {
                bg: 'bg-slate-100 border-slate-200',
                color: 'text-slate-700',
                Icon: Globe,
              };
              const Icon = iconCfg.Icon;
              const desc = SHORT_PROVIDER_DESC[entry.providerId] || entry.category;

              return (
                <div
                  key={entry.providerId}
                  onClick={() => {
                    if (isReadyForOneTap && !isConnected) {
                      void handleStartOAuthDirect(entry);
                    } else {
                      openProviderModal(entry);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (isReadyForOneTap && !isConnected) {
                        void handleStartOAuthDirect(entry);
                      } else {
                        openProviderModal(entry);
                      }
                    }
                  }}
                  className="flex items-center justify-between gap-4 p-4 bg-white border border-slate-200 rounded-xl hover:border-slate-300 hover:bg-slate-50/70 transition-all cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconCfg.bg}`}>
                      <Icon className={`w-5 h-5 ${iconCfg.color}`} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{entry.providerName}</p>
                      <p className="text-xs text-slate-500 truncate mt-0.5">{live?.accountLabel || desc}</p>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {isBusy ? (
                      <span className="text-xs text-slate-500 font-medium">Opening…</span>
                    ) : isConnected ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                        <Check className="w-3.5 h-3.5" />
                        Connected
                      </span>
                    ) : isReadyForOneTap ? (
                      <span className="w-8 h-8 rounded-full border border-slate-200 bg-white flex items-center justify-center text-slate-700 hover:bg-slate-100 transition-colors">
                        <Plus className="w-4 h-4" />
                      </span>
                    ) : (
                      <span className="text-xs font-medium text-slate-500 border border-slate-200 rounded-full px-2.5 py-1 bg-slate-50">
                        Set up
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Live Google Workspace Data Modal */}
      <Modal
        open={Boolean(activeGoogleApp)}
        title={activeGoogleMeta ? activeGoogleMeta.name : 'Google Workspace'}
        onClose={() => {
          setActiveGoogleApp(null);
          setGoogleError(null);
        }}
      >
        {activeGoogleApp && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <p className="text-xs text-slate-600">
                Live data from <span className="font-medium text-slate-900">{workspaceEmail || 'your Google account'}</span>
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={googleLoading}
                  onClick={() => void loadGoogleAppData(activeGoogleApp)}
                  className="text-xs font-medium text-teal-700 hover:underline disabled:opacity-50"
                >
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={() => void handleOneTapGoogleConnect(activeGoogleApp)}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Reconnect
                </button>
              </div>
            </div>

            {googleError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-center justify-between gap-3">
                <span>{googleError}</span>
                <button
                  type="button"
                  onClick={() => void handleOneTapGoogleConnect(activeGoogleApp)}
                  className="shrink-0 font-semibold underline"
                >
                  Reconnect
                </button>
              </div>
            )}

            {actionSuccess && (
              <p className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
                {actionSuccess}
              </p>
            )}

            {googleLoading ? (
              <div className="space-y-2.5 py-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-12 bg-slate-100 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : (
              <>
                {(activeGoogleApp === 'drive' || activeGoogleApp === 'docs') && (
                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {(activeGoogleApp === 'drive' ? driveFiles : docsFiles).length === 0 ? (
                      <p className="text-xs text-slate-500 py-6 text-center">
                        No {activeGoogleApp === 'docs' ? 'Google Docs' : 'Drive files'} found in this account yet.
                      </p>
                    ) : (
                      (activeGoogleApp === 'drive' ? driveFiles : docsFiles).map((file) => (
                        <div
                          key={file.id}
                          className="flex items-center justify-between gap-3 p-3 border border-slate-200 rounded-lg hover:bg-slate-50"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-900 truncate">{file.name}</p>
                            {file.modifiedTime && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Updated {new Date(file.modifiedTime).toLocaleDateString()}
                              </p>
                            )}
                          </div>
                          {file.webViewLink && (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              className="shrink-0 text-teal-700 hover:text-teal-800"
                              title="Open in Google"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeGoogleApp === 'gmail' && (
                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {gmailMessages.length === 0 ? (
                      <p className="text-xs text-slate-500 py-6 text-center">No recent emails found.</p>
                    ) : (
                      gmailMessages.map((msg) => (
                        <div key={msg.id} className="p-3 border border-slate-200 rounded-lg space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900 truncate">{msg.subject}</p>
                            {msg.date && (
                              <span className="text-[11px] text-slate-400 shrink-0">
                                {new Date(msg.date).toLocaleDateString()}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 truncate">{msg.from}</p>
                          {msg.snippet && <p className="text-xs text-slate-500 line-clamp-2">{msg.snippet}</p>}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeGoogleApp === 'calendar' && (
                  <div className="space-y-4">
                    <div className="space-y-2 max-h-52 overflow-y-auto">
                      {calendarEvents.length === 0 ? (
                        <p className="text-xs text-slate-500 py-4 text-center">No upcoming events scheduled.</p>
                      ) : (
                        calendarEvents.map((ev) => {
                          const startRaw = ev.start?.dateTime || ev.start?.date || '';
                          return (
                            <div
                              key={ev.id}
                              className="flex items-center justify-between gap-3 p-3 border border-slate-200 rounded-lg"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-900 truncate">
                                  {ev.summary || '(Untitled event)'}
                                </p>
                                {startRaw && (
                                  <p className="text-[11px] text-slate-500 mt-0.5">
                                    {new Date(startRaw).toLocaleString()}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingAction({
                                    kind: 'delete_event',
                                    eventId: ev.id,
                                    summary: ev.summary || '(Untitled event)',
                                  })
                                }
                                className="shrink-0 p-1.5 text-slate-400 hover:text-red-600 transition-colors"
                                title="Delete event"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <form onSubmit={handleRequestCreateEvent} className="pt-3 border-t border-slate-200 space-y-2.5">
                      <p className="text-xs font-semibold text-slate-900">Add a calendar event</p>
                      <input
                        className={inputCls}
                        placeholder="Event title"
                        value={newEventTitle}
                        onChange={(e) => setNewEventTitle(e.target.value)}
                        required
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="date"
                          className={inputCls}
                          value={newEventDate}
                          onChange={(e) => setNewEventDate(e.target.value)}
                          required
                        />
                        <input
                          type="time"
                          className={inputCls}
                          value={newEventTime}
                          onChange={(e) => setNewEventTime(e.target.value)}
                          required
                        />
                      </div>
                      <input
                        className={inputCls}
                        placeholder="Optional note or description"
                        value={newEventDesc}
                        onChange={(e) => setNewEventDesc(e.target.value)}
                      />
                      <button type="submit" disabled={!newEventTitle.trim()} className={primaryBtnCls}>
                        Schedule Event
                      </button>
                    </form>
                  </div>
                )}
              </>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => void handleDisconnectGoogle()}
                className="text-xs font-medium text-red-700 hover:underline"
              >
                Disconnect Google
              </button>
              <button type="button" onClick={() => setActiveGoogleApp(null)} className={secondaryBtnCls}>
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Mandatory Confirmation Dialog for Calendar Mutations */}
      <Modal
        open={Boolean(pendingAction)}
        title={pendingAction?.kind === 'delete_event' ? 'Confirm Event Deletion' : 'Confirm New Calendar Event'}
        onClose={() => setPendingAction(null)}
      >
        {pendingAction && (
          <div className="space-y-4 text-sm">
            <p className="text-slate-700">
              {pendingAction.kind === 'delete_event' ? (
                <>
                  Delete <span className="font-semibold text-slate-900">“{pendingAction.summary}”</span> from your
                  Google Calendar? This cannot be undone.
                </>
              ) : (
                <>
                  Create <span className="font-semibold text-slate-900">“{pendingAction.summary}”</span> on your Google
                  Calendar for{' '}
                  <span className="font-medium text-slate-900">
                    {new Date(pendingAction.startIso).toLocaleString()}
                  </span>
                  ?
                </>
              )}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPendingAction(null)} className={secondaryBtnCls}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmPendingAction()}
                className={pendingAction.kind === 'delete_event' ? dangerBtnCls : primaryBtnCls}
              >
                {pendingAction.kind === 'delete_event' ? 'Delete Event' : 'Confirm & Create'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Non-Google Provider Setup / Manage Modal (keeps technical setup tucked away) */}
      <Modal
        open={Boolean(selectedProvider)}
        title={selectedProvider ? selectedProvider.providerName : ''}
        onClose={() => {
          setSelectedProvider(null);
          setActionError(null);
          setActionSuccess(null);
        }}
      >
        {selectedProvider && (
          <div className="space-y-4 text-sm">
            {selectedLive?.connected && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md flex items-center justify-between gap-2 text-xs text-emerald-900">
                <span>Connected as {selectedLive.accountLabel || selectedProvider.providerName}</span>
                <button
                  type="button"
                  onClick={() => void handleDisconnectProvider(selectedProvider)}
                  className="font-semibold text-red-700 hover:underline"
                >
                  Disconnect
                </button>
              </div>
            )}

            {/* Self-Hosted WordPress or API Key apps: simple direct form */}
            {selectedProvider.providerId === 'wordpress' && (
              <div className="flex border border-slate-200 rounded-md overflow-hidden text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setWpMode('self_hosted');
                    setActionError(null);
                  }}
                  className={`flex-1 py-2 px-3 transition-colors ${
                    wpMode === 'self_hosted' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Self-Hosted Site
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWpMode('wpcom_oauth');
                    setActionError(null);
                  }}
                  className={`flex-1 py-2 px-3 border-l border-slate-200 transition-colors ${
                    wpMode === 'wpcom_oauth' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  WordPress.com
                </button>
              </div>
            )}

            {isSelectedWpSelfHosted && (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">
                  In WordPress Admin, open <span className="font-medium text-slate-800">Users → Profile → Application Passwords</span>, generate one for AgentOS, and enter it below.
                </p>
                <div>
                  <label className={labelCls}>Site URL (HTTPS)</label>
                  <input
                    name="wp_self_hosted_site_url"
                    autoComplete="off"
                    className={inputCls}
                    placeholder="https://yourdomain.com"
                    value={credForm.wpSiteUrl}
                    onChange={(e) => setCredForm({ ...credForm, wpSiteUrl: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>WordPress Username</label>
                  <input
                    name="wp_self_hosted_username"
                    autoComplete="off"
                    className={inputCls}
                    placeholder="Your WordPress username"
                    value={credForm.wpUsername}
                    onChange={(e) => setCredForm({ ...credForm, wpUsername: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>
                    Application Password {selectedLive?.configuredFields.includes('wpAppPassword') ? '(saved)' : ''}
                  </label>
                  <input
                    type="password"
                    name="wp_self_hosted_app_password"
                    autoComplete="new-password"
                    className={inputCls}
                    placeholder="xxxx xxxx xxxx xxxx"
                    value={credForm.wpAppPassword}
                    onChange={(e) => setCredForm({ ...credForm, wpAppPassword: e.target.value })}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={handleSaveCredentials} className={primaryBtnCls}>
                    {busy ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTestLiveConnection(selectedProvider)}
                    className={secondaryBtnCls}
                  >
                    Test Connection
                  </button>
                </div>
              </div>
            )}

            {!selectedProvider.supportsDirectOAuth && selectedProvider.providerId === 'woocommerce' && (
              <div className="space-y-3">
                <div>
                  <label className={labelCls}>Store URL (HTTPS)</label>
                  <input
                    name="woo_store_url"
                    autoComplete="off"
                    className={inputCls}
                    placeholder="https://yourstore.com"
                    value={credForm.storeUrl}
                    onChange={(e) => setCredForm({ ...credForm, storeUrl: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>
                    REST API Key {selectedLive?.configuredFields.includes('consumerKey') ? '(saved)' : ''}
                  </label>
                  <input
                    type="password"
                    name="woo_consumer_key"
                    autoComplete="new-password"
                    className={inputCls}
                    placeholder="ck_..."
                    value={credForm.consumerKey}
                    onChange={(e) => setCredForm({ ...credForm, consumerKey: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>
                    REST API Secret {selectedLive?.configuredFields.includes('consumerSecret') ? '(saved)' : ''}
                  </label>
                  <input
                    type="password"
                    name="woo_consumer_secret"
                    autoComplete="new-password"
                    className={inputCls}
                    placeholder="cs_..."
                    value={credForm.consumerSecret}
                    onChange={(e) => setCredForm({ ...credForm, consumerSecret: e.target.value })}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={handleSaveCredentials} className={primaryBtnCls}>
                    {busy ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTestLiveConnection(selectedProvider)}
                    className={secondaryBtnCls}
                  >
                    Test Connection
                  </button>
                </div>
              </div>
            )}

            {!selectedProvider.supportsDirectOAuth && selectedProvider.providerId !== 'woocommerce' && (
              <div className="space-y-3">
                <div>
                  <label className={labelCls}>
                    {selectedProvider.providerName} API Key{' '}
                    {selectedLive?.configuredFields.includes('apiKey') ? '(saved)' : ''}
                  </label>
                  <input
                    type="password"
                    name={`api_key_${selectedProvider.providerId}`}
                    autoComplete="new-password"
                    className={inputCls}
                    placeholder="Paste key"
                    value={credForm.apiKey}
                    onChange={(e) => setCredForm({ ...credForm, apiKey: e.target.value })}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={handleSaveCredentials} className={primaryBtnCls}>
                    {busy ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTestLiveConnection(selectedProvider)}
                    className={secondaryBtnCls}
                  >
                    Test Connection
                  </button>
                </div>
              </div>
            )}

            {/* Non-Google OAuth apps: clean one-tap prompt; owner setup tucked behind disclosure */}
            {selectedProvider.supportsDirectOAuth && !isSelectedWpSelfHosted && (
              <div className="space-y-3">
                {selectedLive?.envConfigured ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStartOAuthDirect(selectedProvider)}
                    className={`${primaryBtnCls} w-full`}
                  >
                    {busy ? 'Opening window…' : `Connect ${selectedProvider.providerName}`}
                  </button>
                ) : (
                  <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md p-3">
                    {selectedProvider.providerName} isn’t enabled for one-click sign-in yet. Ask the app owner to
                    complete the one-time setup below.
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => setShowOwnerSetup((prev) => !prev)}
                  className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  {showOwnerSetup ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  App owner setup (advanced)
                </button>

                {showOwnerSetup && (
                  <div className="space-y-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    {selectedCallbackUrl && (
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-medium text-slate-700">Redirect URL</span>
                          <button
                            type="button"
                            onClick={() => void handleCopyCallback(selectedCallbackUrl)}
                            className="text-xs text-teal-700 hover:underline"
                          >
                            {copiedCallback ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <p className="font-mono text-[11px] bg-white border border-slate-200 rounded p-2 break-all text-slate-700">
                          {selectedCallbackUrl}
                        </p>
                      </div>
                    )}
                    <div>
                      <label className={labelCls}>
                        App Client ID {selectedLive?.clientIdPreview ? `(saved: ${selectedLive.clientIdPreview})` : ''}
                      </label>
                      <input
                        name={`oauth_app_client_id_${selectedProvider.providerId}`}
                        autoComplete="off"
                        data-lpignore="true"
                        className={inputCls}
                        placeholder={selectedOAuthHint?.formatHint || 'App Client ID (not your email)'}
                        value={credForm.clientId}
                        onChange={(e) => setCredForm({ ...credForm, clientId: e.target.value })}
                      />
                      {selectedOAuthHint && (
                        <a
                          href={selectedOAuthHint.consoleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block mt-1 text-[11px] text-teal-700 hover:underline"
                        >
                          Open {selectedOAuthHint.label}
                        </a>
                      )}
                    </div>
                    <div>
                      <label className={labelCls}>
                        App Client Secret {selectedLive?.configuredFields.includes('clientSecret') ? '(saved)' : ''}
                      </label>
                      <input
                        type="password"
                        name={`oauth_app_secret_${selectedProvider.providerId}`}
                        autoComplete="new-password"
                        data-lpignore="true"
                        className={inputCls}
                        placeholder="App Client Secret"
                        value={credForm.clientSecret}
                        onChange={(e) => setCredForm({ ...credForm, clientSecret: e.target.value })}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={busy} onClick={handleSaveCredentials} className={primaryBtnCls}>
                        Save App Setup
                      </button>
                      {selectedLive?.configuredFields && selectedLive.configuredFields.length > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteCredentials(selectedProvider)}
                          className={dangerBtnCls}
                        >
                          Delete Saved
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {actionError && (
              <p role="alert" className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-md p-3">
                {actionError}
              </p>
            )}

            {actionSuccess && (
              <p role="status" className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md p-3">
                {actionSuccess}
              </p>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setSelectedProvider(null)} className={secondaryBtnCls}>
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

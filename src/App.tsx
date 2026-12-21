import React, { useCallback, useEffect, useState } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  auth,
  clearWorkspaceAccessToken,
  formatFirestoreErrorMessage,
  googleProvider,
  setWorkspaceAccessToken,
  testFirestoreConnection,
} from './firebase';
import {
  ensureDefaultWorkspace,
  ensureUserProfile,
  loadEnterpriseSnapshot,
  seedEnterpriseDemoWorkspace,
} from './lib/dataService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { AppShell } from './components/AppShell';
import { CommandCentreView } from './views/CommandCentreView';
import { ProjectsView } from './views/ProjectsView';
import { AgentsView } from './views/AgentsView';
import { McpConnectionsView } from './views/McpConnectionsView';
import { McpServerView } from './views/McpServerView';
import { IntegrationsView } from './views/IntegrationsView';
import { WorkflowsView } from './views/WorkflowsView';
import { TasksView } from './views/TasksView';
import { ApprovalsView } from './views/ApprovalsView';
import {
  AssetsView,
  ContentCalendarView,
  KnowledgeVaultView,
} from './views/VaultCalendarAssetsViews';
import {
  AnalyticsView,
  AuditHistoryView,
  SettingsSecurityView,
} from './views/AnalyticsAuditSettingsViews';
import type {
  EnterpriseSnapshot,
  EnvStatusEntry,
  NavSection,
  ProviderCatalogEntry,
  RuntimeInfo,
  ToolRegistryEntry,
} from './types';

const EMPTY_SNAPSHOT: EnterpriseSnapshot = {
  workspaces: [],
  projects: [],
  projectSpecs: [],
  agents: [],
  mcpServers: [],
  connectors: [],
  oauthGrants: [],
  workflows: [],
  tasks: [],
  approvals: [],
  knowledgeItems: [],
  calendarItems: [],
  assets: [],
  auditEvents: [],
  workspaceConfigs: [],
};

function AgentOsApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [isEmailVerified, setIsEmailVerified] = useState(false);

  const [active, setActive] = useState<NavSection>('command_centre');
  const [data, setData] = useState<EnterpriseSnapshot>(EMPTY_SNAPSHOT);
  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const [providers, setProviders] = useState<ProviderCatalogEntry[]>([]);
  const [tools, setTools] = useState<ToolRegistryEntry[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [envStatus, setEnvStatus] = useState<EnvStatusEntry[]>([]);

  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setIsEmailVerified(Boolean(u?.emailVerified));
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const loadBackendMeta = useCallback(async () => {
    try {
      const [rtRes, catRes, regRes, cfgRes] = await Promise.all([
        fetch('/api/runtime'),
        fetch('/api/integrations/catalog'),
        fetch('/api/integrations/registry'),
        fetch('/api/config/status'),
      ]);
      if (rtRes.ok) setRuntime(await rtRes.json());
      if (catRes.ok) {
        const cat = await catRes.json();
        setProviders(cat.providers || []);
      }
      if (regRes.ok) {
        const reg = await regRes.json();
        setTools(reg.tools || []);
        setScopes(reg.scopes || []);
      }
      if (cfgRes.ok) {
        const cfgJson = await cfgRes.json();
        setEnvStatus(cfgJson.items || []);
      }
    } catch {
      // Transient fetch failures leave prior metadata visible
    }
  }, []);

  const reloadFirestore = useCallback(async () => {
    if (!user) return;
    setLoadingData(true);
    try {
      const snap = await loadEnterpriseSnapshot(user.uid);
      setData(snap);
      setAppError(null);
    } catch (err) {
      setAppError(formatFirestoreErrorMessage(err));
    } finally {
      setLoadingData(false);
    }
  }, [user]);

  const handleEnsureWorkspace = useCallback(async (): Promise<string> => {
    if (!user) return '';
    try {
      const wsId = await ensureDefaultWorkspace(user.uid);
      await reloadFirestore();
      return wsId;
    } catch (err) {
      setAppError(formatFirestoreErrorMessage(err));
      throw err;
    }
  }, [user, reloadFirestore]);

  useEffect(() => {
    void loadBackendMeta();
  }, [loadBackendMeta]);

  useEffect(() => {
    if (!user || !isEmailVerified) {
      setData(EMPTY_SNAPSHOT);
      return;
    }
    let cancelled = false;
    const init = async () => {
      try {
        await user.getIdToken(true);
        await ensureUserProfile(user);
        await ensureDefaultWorkspace(user.uid);
        if (!cancelled) await reloadFirestore();
      } catch (err) {
        if (!cancelled) {
          setAppError(formatFirestoreErrorMessage(err));
        }
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [user, isEmailVerified, reloadFirestore]);

  const mapAuthError = (err: unknown): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return 'Invalid email or password.';
    }
    if (code === 'auth/operation-not-allowed') {
      return 'Email/Password sign-in is not enabled yet in Firebase Console (Authentication → Sign-in method).';
    }
    if (code === 'auth/too-many-requests') {
      return 'Too many attempts. Please wait a moment and try again.';
    }
    if (code === 'auth/invalid-email') {
      return 'Please enter a valid email address.';
    }
    return err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setSigningIn(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      if (cred?.accessToken) {
        setWorkspaceAccessToken(cred.accessToken, result.user.email);
      }
    } catch (err) {
      setAuthError(mapAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    setAuthError(null);
    setAuthNotice(null);
    setSigningIn(true);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      setAuthError(mapAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleResetPassword = async (email: string) => {
    setAuthError(null);
    setAuthNotice(null);
    if (!email) {
      setAuthError('Enter your email address first to receive a password reset link.');
      return;
    }
    setSigningIn(true);
    try {
      await sendPasswordResetEmail(auth, email);
      setAuthNotice('If an account exists for that email, a password reset link has been sent.');
    } catch (err) {
      setAuthError(mapAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleSendVerification = async () => {
    if (!user) return;
    setVerifying(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await sendEmailVerification(user);
      setAuthNotice('Verification email sent. Check your inbox and click the link, then refresh status.');
    } catch (err) {
      setAuthError(mapAuthError(err));
    } finally {
      setVerifying(false);
    }
  };

  const handleCheckVerified = async () => {
    if (!user) return;
    setVerifying(true);
    setAuthError(null);
    try {
      await user.reload();
      await user.getIdToken(true);
      const verified = Boolean(auth.currentUser?.emailVerified);
      setIsEmailVerified(verified);
      if (verified && auth.currentUser) {
        setAuthNotice(null);
        await ensureUserProfile(auth.currentUser);
        await ensureDefaultWorkspace(auth.currentUser.uid);
        await reloadFirestore();
      } else {
        setAuthError('Email is still unverified. Click the link in your inbox and try again.');
      }
    } catch (err) {
      setAuthError(formatFirestoreErrorMessage(err));
    } finally {
      setVerifying(false);
    }
  };

  const handleSignOut = async () => {
    clearWorkspaceAccessToken();
    await signOut(auth);
    setAuthNotice(null);
    setAuthError(null);
    setAppError(null);
    setActive('command_centre');
  };

  const handleSeedDemo = async () => {
    if (!user || seeding) return;
    setSeeding(true);
    setAppError(null);
    try {
      await seedEnterpriseDemoWorkspace(user.uid);
      await reloadFirestore();
    } catch (err) {
      setAppError(formatFirestoreErrorMessage(err));
    } finally {
      setSeeding(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-500">Loading AgentOS…</p>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        onGoogleSignIn={handleGoogleSignIn}
        onEmailSignIn={handleEmailSignIn}
        onResetPassword={handleResetPassword}
        signingIn={signingIn}
        error={authError}
        notice={authNotice}
      />
    );
  }

  if (!isEmailVerified) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-7 space-y-4">
          <h1 className="text-lg font-semibold text-slate-900">Verify your email to continue</h1>
          <p className="text-sm text-slate-600">
            Your account (<span className="font-medium text-slate-900">{user.email}</span>) is signed in, but Firestore security rules require a verified email address before reading or saving workspace data.
          </p>
          {authNotice && (
            <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md p-3">
              {authNotice}
            </p>
          )}
          {authError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md p-3">
              {authError}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              disabled={verifying}
              onClick={handleSendVerification}
              className="px-4 py-2 text-sm font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50"
            >
              Send Verification Email
            </button>
            <button
              type="button"
              disabled={verifying}
              onClick={handleCheckVerified}
              className="px-3.5 py-2 text-sm font-medium bg-white text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
            >
              Refresh Status
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-3.5 py-2 text-sm font-medium text-slate-600 hover:text-slate-900"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const workspace = data.workspaces[0];
  const workspaceId = workspace?.id || '';
  const workspaceName = workspace?.name || 'AgentOS Workspace';
  const pendingApprovalsCount = data.approvals.filter((a) => a.status === 'pending').length;

  return (
    <AppShell
      active={active}
      onNavigate={setActive}
      workspaceName={workspaceName}
      userEmail={user.email || ''}
      pendingApprovalsCount={pendingApprovalsCount}
      mode={runtime?.mode || 'demo'}
      refreshing={loadingData}
      onRefresh={() => {
        void reloadFirestore();
        void loadBackendMeta();
      }}
      onSignOut={() => {
        void handleSignOut();
      }}
      errorMessage={appError}
      onDismissError={() => setAppError(null)}
    >
      {active === 'command_centre' && (
        <CommandCentreView
          data={data}
          runtime={runtime}
          seeding={seeding}
          onSeedDemo={handleSeedDemo}
          onNavigate={setActive}
        />
      )}
      {active === 'projects' && (
        <ProjectsView uid={user.uid} workspaceId={workspaceId} data={data} onReload={reloadFirestore} />
      )}
      {active === 'agents' && (
        <AgentsView uid={user.uid} workspaceId={workspaceId} data={data} onReload={reloadFirestore} />
      )}
      {active === 'mcp_connections' && (
        <McpConnectionsView uid={user.uid} workspaceId={workspaceId} data={data} onReload={reloadFirestore} />
      )}
      {active === 'mcp_server' && (
        <McpServerView
          uid={user.uid}
          workspaceId={workspaceId}
          data={data}
          runtime={runtime}
          tools={tools}
          scopes={scopes}
          onReload={reloadFirestore}
        />
      )}
      {active === 'integrations' && (
        <IntegrationsView
          uid={user.uid}
          workspaceId={workspaceId}
          data={data}
          providers={providers}
          runtime={runtime}
          getIdToken={() => user.getIdToken()}
          onReload={reloadFirestore}
          onEnsureWorkspace={handleEnsureWorkspace}
        />
      )}
      {active === 'workflows' && (
        <WorkflowsView uid={user.uid} workspaceId={workspaceId} data={data} onReload={reloadFirestore} />
      )}
      {active === 'tasks' && (
        <TasksView uid={user.uid} workspaceId={workspaceId} data={data} onReload={reloadFirestore} />
      )}
      {active === 'approvals' && (
        <ApprovalsView uid={user.uid} workspaceId={workspaceId} data={data} onReload={reloadFirestore} />
      )}
      {active === 'knowledge' && (
        <KnowledgeVaultView uid={user.uid} workspaceId={workspaceId} data={data} onReload={reloadFirestore} />
      )}
      {active === 'calendar' && (
        <ContentCalendarView uid={user.uid} workspaceId={workspaceId} data={data} onReload={reloadFirestore} />
      )}
      {active === 'assets' && (
        <AssetsView uid={user.uid} workspaceId={workspaceId} data={data} onReload={reloadFirestore} />
      )}
      {active === 'analytics' && <AnalyticsView data={data} />}
      {active === 'audit' && <AuditHistoryView data={data} />}
      {active === 'settings' && (
        <SettingsSecurityView
          uid={user.uid}
          workspaceId={workspaceId}
          data={data}
          runtime={runtime}
          envStatus={envStatus}
          getIdToken={() => user.getIdToken()}
          onReload={reloadFirestore}
        />
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AgentOsApp />
    </ErrorBoundary>
  );
}

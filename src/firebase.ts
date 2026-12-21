import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/documents.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.readonly',
] as const;

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_WORKSPACE_SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({ prompt: 'select_account' });

function createWorkspaceAuthProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: 'consent select_account' });
  return provider;
}

// Strict in-memory cache for Google Workspace OAuth access token (never localStorage/sessionStorage).
let cachedWorkspaceToken: string | null = null;
let cachedWorkspaceEmail: string | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedWorkspaceToken = null;
    cachedWorkspaceEmail = null;
  }
});

export function setWorkspaceAccessToken(token: string | null, email?: string | null): void {
  cachedWorkspaceToken = token;
  if (token) {
    cachedWorkspaceEmail = email || cachedWorkspaceEmail || auth.currentUser?.email || null;
  } else {
    cachedWorkspaceEmail = null;
  }
}

export function getWorkspaceAccessToken(): string | null {
  return cachedWorkspaceToken;
}

export function getWorkspaceAccountEmail(): string | null {
  return cachedWorkspaceEmail;
}

export function clearWorkspaceAccessToken(): void {
  cachedWorkspaceToken = null;
  cachedWorkspaceEmail = null;
}

export async function connectGoogleWorkspace(): Promise<{
  user: User;
  accessToken: string;
  accountEmail: string;
}> {
  const provider = createWorkspaceAuthProvider();
  const currentUser = auth.currentUser;

  let result;
  if (!currentUser) {
    result = await signInWithPopup(auth, provider);
  } else {
    const alreadyLinked = currentUser.providerData.some((p) => p.providerId === 'google.com');
    if (alreadyLinked) {
      result = await reauthenticateWithPopup(currentUser, provider);
    } else {
      try {
        result = await linkWithPopup(currentUser, provider);
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        if (code === 'auth/provider-already-linked') {
          result = await reauthenticateWithPopup(currentUser, provider);
        } else if (code === 'auth/credential-already-in-use') {
          throw new Error(
            'That Google account is already registered as a separate AgentOS login. Sign out and use "Continue with Google" with that account, or pick a different Google account.',
          );
        } else {
          throw err;
        }
      }
    }
  }

  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Google did not return an access token. Please allow the requested permissions and try again.');
  }

  const googleEmail =
    result.user.providerData.find((p) => p.providerId === 'google.com')?.email ||
    result.user.email ||
    'Google account';

  setWorkspaceAccessToken(credential.accessToken, googleEmail);
  return {
    user: result.user,
    accessToken: credential.accessToken,
    accountEmail: googleEmail,
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    try {
      const parsed = JSON.parse(error.message) as { error?: string; path?: string; operationType?: string };
      if (parsed && typeof parsed.error === 'string') {
        const op = parsed.operationType ? `${parsed.operationType} ` : '';
        const target = parsed.path ? ` (${parsed.path})` : '';
        if (parsed.error.toLowerCase().includes('insufficient permissions') || parsed.error.toLowerCase().includes('permission-denied')) {
          return `Permission denied on ${op}${target || 'Firestore'}. Ensure your email is verified and refresh your session.`;
        }
        return `${parsed.error}${target}`;
      }
    } catch {
      // Plain error message
    }
    return error.message;
  }
  return String(error || 'Unexpected database error.');
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (!auth.currentUser) {
    return true;
  }
  try {
    await getDocFromServer(doc(db, 'users', auth.currentUser.uid));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client appears offline).');
      return false;
    }
    return true;
  }
}

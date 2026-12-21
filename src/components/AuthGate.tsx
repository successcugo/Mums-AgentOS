import React, { useState } from 'react';
import { ShieldCheck, Layers, Server } from 'lucide-react';
import { inputCls, labelCls } from './UiPrimitives';

export function AuthGate({
  onGoogleSignIn,
  onEmailSignIn,
  onResetPassword,
  signingIn,
  error,
  notice,
}: {
  onGoogleSignIn: () => void;
  onEmailSignIn: (email: string, password: string) => void;
  onResetPassword: (email: string) => void;
  signingIn: boolean;
  error: string | null;
  notice: string | null;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    onEmailSignIn(email.trim(), password);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      <div className="lg:w-[54%] bg-slate-900 text-slate-100 p-8 sm:p-12 lg:p-16 flex flex-col justify-between">
        <div>
          <span className="font-display text-xl font-semibold tracking-tight text-white">
            AgentOS
          </span>
        </div>

        <div className="my-12 lg:my-0 max-w-xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white leading-tight">
            Central operating system for your online enterprise.
          </h1>
          <p className="mt-4 text-base text-slate-300 leading-relaxed">
            Connect external AI agents through an OAuth-protected MCP endpoint, isolate every brand’s operating constitution, govern sensitive actions with payload-bound approvals, and host cleanly on Render Free Tier.
          </p>

          <div className="mt-10 space-y-5 border-t border-slate-800 pt-8">
            <div className="flex items-start gap-3.5">
              <ShieldCheck className="w-5 h-5 text-teal-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-white">Three-layer identity separation</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Firebase Auth identifies you as the dashboard owner, provider OAuth connects business APIs, and AgentOS’s OAuth layer authorizes external MCP agents.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3.5">
              <Layers className="w-5 h-5 text-teal-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-white">Bidirectional MCP architecture</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Expose scoped <span className="font-mono text-slate-300">agentos.*</span> tools at <span className="font-mono text-slate-300">/mcp</span> while safely discovering remote MCP servers with SSRF validation.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3.5">
              <Server className="w-5 h-5 text-teal-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-white">Single-service Render deployment</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Frontend, API, MCP server, OAuth callbacks, and lightweight UptimeRobot health probes run from one stateless service.
                </p>
              </div>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-500">
          External actions require configured server credentials and OAuth authorization. Publishing, emails, and payments stay protected behind human approval.
        </p>
      </div>

      <div className="flex-1 flex items-center justify-center p-8 sm:p-12">
        <div className="w-full max-w-sm bg-white border border-slate-200 rounded-lg p-7">
          <h2 className="text-xl font-semibold text-slate-900">Sign in to AgentOS</h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Accounts are provisioned directly in Firebase Authentication. Self-registration is disabled.
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="auth-email" className={labelCls}>Email address</label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                className={inputCls}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="auth-password" className="text-xs font-medium text-slate-700">
                  Password
                </label>
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => onResetPassword(email.trim())}
                  className="text-xs font-medium text-teal-700 hover:underline disabled:opacity-50"
                >
                  Forgot password?
                </button>
              </div>
              <input
                id="auth-password"
                type="password"
                autoComplete="current-password"
                required
                className={inputCls}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
              />
            </div>

            <button
              type="submit"
              disabled={signingIn || !email.trim() || !password}
              className="w-full py-2.5 px-4 text-sm font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-60 transition-colors"
            >
              {signingIn ? 'Signing in…' : 'Sign in with Email'}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="flex-1 h-px bg-slate-200" />
            <span className="text-xs text-slate-400">or</span>
            <div className="flex-1 h-px bg-slate-200" />
          </div>

          <button
            type="button"
            onClick={onGoogleSignIn}
            disabled={signingIn}
            className="w-full py-2.5 px-4 text-sm font-medium bg-white text-slate-800 border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-60 transition-colors flex items-center justify-center gap-2.5"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            <span>Sign in with Google</span>
          </button>

          {notice && (
            <p className="mt-4 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md p-3" role="status">
              {notice}
            </p>
          )}

          {error && (
            <p className="mt-4 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md p-3" role="alert">
              {error}
            </p>
          )}

          <div className="mt-6 pt-5 border-t border-slate-200 text-xs text-slate-500 space-y-1.5">
            <p>Access is enforced by Firestore Security Rules scoped strictly to your verified user ID.</p>
            <p>Email addresses are stored privately and never exposed on public workspace profiles.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

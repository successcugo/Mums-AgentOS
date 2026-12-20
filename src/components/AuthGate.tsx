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
          Stage 1 MVP operates in Demo mode for external connectors. No live publishing, emails, or payments run without explicit production credentials and human approval.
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
            className="w-full py-2.5 px-4 text-sm font-medium bg-white text-slate-800 border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-60 transition-colors"
          >
            Continue with Google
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

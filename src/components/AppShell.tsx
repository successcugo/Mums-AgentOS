import React, { useState } from 'react';
import {
  LayoutDashboard,
  FolderKanban,
  Bot,
  PlugZap,
  Server,
  Cable,
  GitBranch,
  ListChecks,
  ShieldAlert,
  BookOpen,
  CalendarDays,
  Image as ImageIcon,
  BarChart3,
  History,
  Settings,
  Menu,
  X,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import type { NavSection } from '../types';

interface NavGroup {
  label: string;
  items: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Enterprise',
    items: [
      { id: 'command_centre', label: 'Command Centre', icon: LayoutDashboard },
      { id: 'projects', label: 'Businesses & Projects', icon: FolderKanban },
      { id: 'agents', label: 'Agents', icon: Bot },
    ],
  },
  {
    label: 'Connectivity',
    items: [
      { id: 'mcp_connections', label: 'MCP Connections', icon: PlugZap },
      { id: 'mcp_server', label: 'MCP Server', icon: Server },
      { id: 'integrations', label: 'Integrations', icon: Cable },
    ],
  },
  {
    label: 'Operations',
    items: [
      { id: 'workflows', label: 'Workflows', icon: GitBranch },
      { id: 'tasks', label: 'Tasks', icon: ListChecks },
      { id: 'approvals', label: 'Approvals', icon: ShieldAlert },
    ],
  },
  {
    label: 'Content & Data',
    items: [
      { id: 'knowledge', label: 'Knowledge Vault', icon: BookOpen },
      { id: 'calendar', label: 'Content Calendar', icon: CalendarDays },
      { id: 'assets', label: 'Assets', icon: ImageIcon },
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    ],
  },
  {
    label: 'Governance',
    items: [
      { id: 'audit', label: 'Audit History', icon: History },
      { id: 'settings', label: 'Settings & Security', icon: Settings },
    ],
  },
];

const SECTION_TITLES: Record<NavSection, string> = {
  command_centre: 'Command Centre',
  projects: 'Businesses & Projects',
  agents: 'Agents',
  mcp_connections: 'MCP Connections',
  mcp_server: 'MCP Server',
  integrations: 'Integrations',
  workflows: 'Workflows',
  tasks: 'Tasks',
  approvals: 'Approvals',
  knowledge: 'Knowledge Vault',
  calendar: 'Content Calendar',
  assets: 'Assets',
  analytics: 'Analytics',
  audit: 'Audit History',
  settings: 'Settings & Security',
};

export function AppShell({
  active,
  onNavigate,
  workspaceName,
  userEmail,
  pendingApprovalsCount,
  mode,
  refreshing,
  onRefresh,
  onSignOut,
  errorMessage,
  onDismissError,
  children,
}: {
  active: NavSection;
  onNavigate: (section: NavSection) => void;
  workspaceName: string;
  userEmail: string;
  pendingApprovalsCount: number;
  mode: 'demo' | 'live';
  refreshing: boolean;
  onRefresh: () => void;
  onSignOut: () => void;
  errorMessage?: string | null;
  onDismissError?: () => void;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleSelect = (id: NavSection) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200 select-none">
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800 shrink-0">
        <span className="font-display text-lg font-semibold tracking-tight text-white whitespace-nowrap">
          AgentOS
        </span>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-5" aria-label="Main navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="px-2.5 mb-1.5 text-xs font-medium text-slate-400">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = active === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-sm transition-colors text-left ${
                        isActive
                          ? 'bg-slate-800 text-white font-medium'
                          : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 shrink-0 opacity-85" />
                        <span className="truncate whitespace-nowrap">{item.label}</span>
                      </span>
                      {item.id === 'approvals' && pendingApprovalsCount > 0 && (
                        <span className="text-xs font-mono tabular-nums text-amber-300 shrink-0">
                          {pendingApprovalsCount}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-slate-800 shrink-0">
        <div className="px-2.5 py-1.5 mb-1">
          <p className="text-xs font-medium text-slate-200 truncate">{workspaceName}</p>
          <p className="text-xs text-slate-400 truncate">{userEmail || 'Signed in'}</p>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-xs text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 fixed inset-y-0 left-0 z-30">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-64 h-full relative z-50">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-14 sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
              <span className="text-slate-500 hidden sm:inline">{workspaceName}</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-medium text-slate-900 truncate">{SECTION_TITLES[active]}</span>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className={`text-xs font-medium hidden sm:inline whitespace-nowrap ${mode === 'live' ? 'text-teal-700' : 'text-amber-700'}`}>
              {mode === 'demo' ? 'Sandbox Mode' : 'Live · OAuth 2.1'}
            </span>
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Sync</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto space-y-5">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start justify-between gap-4 p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800"
            >
              <span className="leading-relaxed break-words">{errorMessage}</span>
              {onDismissError && (
                <button
                  type="button"
                  onClick={onDismissError}
                  aria-label="Dismiss error"
                  className="shrink-0 font-medium text-red-700 hover:text-red-900"
                >
                  Dismiss
                </button>
              )}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}

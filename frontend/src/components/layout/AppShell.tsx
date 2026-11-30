import { useEffect, useRef, useState, Suspense } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { PageErrorBoundary } from './PageErrorBoundary';
import { PageSkeleton } from '../ui/PageSkeleton';
import { ChevronsLeft, ChevronsRight, Download, LogOut, Menu, Settings, ShieldCheck, WifiOff, X } from 'lucide-react';
import { promptInstall, usePwa } from '../../pwa/serviceWorker';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../hooks/useOnline';
import { CURRENT_PHASE, findNavItem, navFor, type NavItem } from '../../app/navigation';
import { ROLE_LABELS } from '../../types';
import { useToast } from '../ui/Toast';

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/" className="flex min-w-0 items-center gap-2.5 rounded-md" aria-label="PromptShield AI home">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-accent/30 bg-accent-soft text-accent"><ShieldCheck className="h-[18px] w-[18px]" aria-hidden /></span>
      {!compact && (
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-sm font-semibold">PromptShield AI</span>
          <span className="block truncate text-[11px] text-fg-subtle">AI security assessment</span>
        </span>
      )}
    </Link>
  );
}

function NavList({ items, compact, onNavigate }: { items: NavItem[]; compact: boolean; onNavigate?: () => void }) {
  return (
    <ul className="space-y-0.5">
      {items.map((item) => (
        <li key={item.to}>
          <NavLink
            to={item.to}
            end={item.to === '/'}
            onClick={onNavigate}
            title={compact ? item.label : undefined}
            className={({ isActive }) =>
              `group flex min-h-[40px] items-center gap-3 rounded-lg px-3 text-sm transition-colors ${compact ? 'justify-center px-0' : ''} ${
                isActive ? 'bg-accent-soft font-medium text-accent' : 'text-fg-muted hover:bg-ink-750 hover:text-fg'}`
            }
          >
            <item.icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
            {compact ? <span className="sr-only">{item.label}</span> : <span className="min-w-0 flex-1 truncate">{item.label}</span>}
            {!compact && item.phase > CURRENT_PHASE && <span className="rounded border border-line px-1.5 text-[10px] text-fg-subtle">Soon</span>}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, []);
  if (!user) return null;
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const signOut = async () => {
    setOpen(false);
    try { await logout(); toast('success', 'You have been signed out.'); } catch { toast('info', 'Signed out on this device.'); }
    navigate('/login', { replace: true });
  };
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`Account menu: ${user.name}, ${ROLE_LABELS[user.role]}`} className="flex min-h-[40px] items-center gap-2 rounded-lg px-1.5 hover:bg-ink-750 sm:px-2">
        <span className="grid h-8 w-8 place-items-center rounded-full border border-ai/30 bg-ai-soft text-xs font-semibold text-ai">{initials}</span>
        <span className="hidden text-left leading-tight sm:block">
          <span className="block max-w-[160px] truncate text-sm">{user.name}</span>
          <span className="block text-[11px] text-fg-subtle">{ROLE_LABELS[user.role]}</span>
        </span>
      </button>
      {open && (
        <div role="menu" className="panel absolute right-0 top-full z-40 mt-2 w-60 p-1.5">
          <div className="border-b border-line px-3 py-2 text-xs text-fg-subtle"><p className="truncate text-sm text-fg">{user.email}</p>{ROLE_LABELS[user.role]}</div>
          <Link role="menuitem" to="/settings" onClick={() => setOpen(false)} className="mt-1 flex min-h-[40px] items-center gap-2 rounded-md px-3 text-sm hover:bg-ink-750"><Settings className="h-4 w-4" /> Account settings</Link>
          <button role="menuitem" onClick={signOut} className="flex min-h-[40px] w-full items-center gap-2 rounded-md px-3 text-sm text-out-fail hover:bg-ink-750"><LogOut className="h-4 w-4" /> Sign out</button>
        </div>
      )}
    </div>
  );
}

export function AppShell() {
  const { user } = useAuth();
  const online = useOnline();
  const pwa = usePwa();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('psai.sidebar') === 'collapsed');
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [location.pathname]);
  useEffect(() => localStorage.setItem('psai.sidebar', collapsed ? 'collapsed' : 'expanded'), [collapsed]);
  useEffect(() => {
    if (!drawer) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [drawer]);
  const items = user ? navFor(user.role) : [];
  const current = user ? findNavItem(user.role, location.pathname) : undefined;
  useDocumentTitle(current?.label);
  if (!user) return null;

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-ink-950">Skip to content</a>

      {/* Sidebar: rail on tablet, full or collapsible on laptop/desktop */}
      <aside aria-label="Primary navigation" className={`fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-line bg-ink-850/95 backdrop-blur md:flex ${collapsed ? 'md:w-[72px]' : 'md:w-[72px] lg:w-64'}`}>
        <div className={`flex h-16 items-center border-b border-line px-4 ${collapsed ? 'justify-center' : 'lg:justify-between justify-center'}`}>
          <span className={collapsed ? '' : 'lg:hidden'}><Brand compact /></span>
          {!collapsed && <span className="hidden lg:block"><Brand /></span>}
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <span className={collapsed ? '' : 'lg:hidden'}><NavList items={items} compact /></span>
          {!collapsed && <span className="hidden lg:block"><NavList items={items} compact={false} /></span>}
        </nav>
        <div className="hidden border-t border-line p-3 lg:block">
          <button onClick={() => setCollapsed((c) => !c)} className={`flex min-h-[40px] w-full items-center gap-2 rounded-lg px-3 text-sm text-fg-subtle hover:bg-ink-750 hover:text-fg ${collapsed ? 'justify-center px-0' : ''}`} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /> Collapse</>}
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-ink-950/70" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[min(84vw,300px)] flex-col border-r border-line bg-ink-850">
            <div className="flex h-16 items-center justify-between border-b border-line px-4">
              <Brand />
              <button onClick={() => setDrawer(false)} className="grid h-10 w-10 place-items-center rounded-lg text-fg-muted hover:bg-ink-750" aria-label="Close navigation"><X className="h-5 w-5" /></button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4"><NavList items={items} compact={false} onNavigate={() => setDrawer(false)} /></nav>
          </div>
        </div>
      )}

      <div className={`flex min-h-dvh flex-col md:pl-[72px] ${collapsed ? '' : 'lg:pl-64'}`}>
        <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b border-line bg-ink-900/85 px-3 backdrop-blur sm:px-5">
          <button onClick={() => setDrawer(true)} className="grid h-10 w-10 place-items-center rounded-lg text-fg-muted hover:bg-ink-750 md:hidden" aria-label="Open navigation"><Menu className="h-5 w-5" /></button>
          <span className="md:hidden"><Brand compact /></span>
          <p className="ml-1 min-w-0 flex-1 truncate text-sm text-fg-muted"><span className="hidden sm:inline">{ROLE_LABELS[user.role]} workspace</span>{current && <span className="sm:before:mx-2 sm:before:content-['/']"><span className="text-fg">{current.label}</span></span>}</p>
          {pwa.canInstall && !pwa.installed && (
            <button onClick={() => promptInstall()} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs text-fg-muted hover:bg-ink-750" aria-label="Install PromptShield AI as an app">
              <Download className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">Install app</span>
            </button>
          )}
          <span role="status" aria-label={online ? 'Connection: online' : 'Connection: offline'} className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs ${online ? 'border-out-pass/30 text-out-pass' : 'border-out-inconclusive/40 text-out-inconclusive'}`}>
            <span className={`h-2 w-2 rounded-full ${online ? 'bg-out-pass' : 'bg-out-inconclusive'}`} aria-hidden /><span className="hidden sm:inline" aria-hidden>{online ? 'Online' : 'Offline'}</span>
          </span>
          <UserMenu />
        </header>
        {!online && (
          <div role="alert" className="flex items-start gap-2 border-b border-out-inconclusive/30 bg-out-inconclusive/10 px-4 py-2.5 text-sm sm:px-6">
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-out-inconclusive" aria-hidden />
            <p>You are offline. Scans, target connections, reports and other server actions need a connection and are disabled. Nothing is queued while offline.</p>
          </div>
        )}
        <main id="main" className="mx-auto w-full max-w-content flex-1 px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
          <PageErrorBoundary resetKey={location.pathname}><Suspense fallback={<PageSkeleton />}><Outlet /></Suspense></PageErrorBoundary>
        </main>
      </div>
    </div>
  );
}

function useDocumentTitle(label?: string) {
  useEffect(() => {
    document.title = label ? `${label} | PromptShield AI` : 'PromptShield AI';
  }, [label]);
}

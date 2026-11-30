import { lazy, useEffect, useState, type ReactNode } from 'react';
import { OfflineScreen } from '../pwa/OfflineScreen';
import { UpdatePrompt } from '../pwa/UpdatePrompt';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from '../contexts/AuthContext';
import { ToastProvider } from '../components/ui/Toast';
import { Spinner } from '../components/ui/Feedback';
import { AppShell } from '../components/layout/AppShell';
import { LoginPage } from '../features/auth/LoginPage';
import { ForgotPasswordPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from '../features/auth/AccountPages';
import { AccessDeniedPage, ModulePendingPage, NotFoundPage } from '../features/common/StatusPages';
import { CURRENT_PHASE, NAVIGATION } from './navigation';
import type { Role } from '../types';

// Screens are split into separate chunks and loaded on first visit; sign-in pages stay in the
// main bundle so the first page renders without an extra request.
// Module loaders, shared by lazy() and by preloading (so a chunk is fetched only once).
const load = {
  AuditPages: () => import('../features/admin/AuditPages'),
  ConfigPages: () => import('../features/admin/ConfigPages'),
  UsersPage: () => import('../features/admin/UsersPage'),
  AddApplicationPage: () => import('../features/applications/AddApplicationPage'),
  ApplicationDetailPage: () => import('../features/applications/ApplicationDetailPage'),
  ApplicationsPage: () => import('../features/applications/ApplicationsPage'),
  BenchmarksPage: () => import('../features/benchmarks/BenchmarksPage'),
  DisclosureTestPage: () => import('../features/disclosure/DisclosureTestPage'),
  HelpPage: () => import('../features/common/HelpPage'),
  OverviewPage: () => import('../features/dashboard/OverviewPage'),
  FindingsPage: () => import('../features/findings/FindingsPage'),
  ReviewPages: () => import('../features/findings/ReviewPages'),
  ReportsPage: () => import('../features/reports/ReportsPage'),
  NewScanPage: () => import('../features/scans/NewScanPage'),
  ScanDetailPage: () => import('../features/scans/ScanDetailPage'),
  ScansPage: () => import('../features/scans/ScansPage'),
  SettingsPage: () => import('../features/settings/SettingsPage'),
  TestLibraryPage: () => import('../features/tests/TestLibraryPage'),
  AgentsPage: () => import('../features/workbench/AgentsPage'),
  RagPage: () => import('../features/workbench/RagPage'),
};

const OverviewPage = lazy(() => load.OverviewPage().then((m) => ({ default: m.OverviewPage })));
const UsersPage = lazy(() => load.UsersPage().then((m) => ({ default: m.UsersPage })));
const AuditLogPage = lazy(() => load.AuditPages().then((m) => ({ default: m.AuditLogPage })));
const OutboxPage = lazy(() => load.AuditPages().then((m) => ({ default: m.OutboxPage })));
const PlatformSettingsPage = lazy(() => load.ConfigPages().then((m) => ({ default: m.PlatformSettingsPage })));
const ProvidersPage = lazy(() => load.ConfigPages().then((m) => ({ default: m.ProvidersPage })));
const ApplicationsPage = lazy(() => load.ApplicationsPage().then((m) => ({ default: m.ApplicationsPage })));
const AddApplicationPage = lazy(() => load.AddApplicationPage().then((m) => ({ default: m.AddApplicationPage })));
const ApplicationDetailPage = lazy(() => load.ApplicationDetailPage().then((m) => ({ default: m.ApplicationDetailPage })));
const TestLibraryPage = lazy(() => load.TestLibraryPage().then((m) => ({ default: m.TestLibraryPage })));
const ScansPage = lazy(() => load.ScansPage().then((m) => ({ default: m.ScansPage })));
const NewScanPage = lazy(() => load.NewScanPage().then((m) => ({ default: m.NewScanPage })));
const ScanDetailPage = lazy(() => load.ScanDetailPage().then((m) => ({ default: m.ScanDetailPage })));
const FindingsPage = lazy(() => load.FindingsPage().then((m) => ({ default: m.FindingsPage })));
const FindingDetailPage = lazy(() => load.ReviewPages().then((m) => ({ default: m.FindingDetailPage })));
const ReviewHistoryPage = lazy(() => load.ReviewPages().then((m) => ({ default: m.ReviewHistoryPage })));
const ReviewWorkspace = lazy(() => load.ReviewPages().then((m) => ({ default: m.ReviewWorkspace })));
const ReportsPage = lazy(() => load.ReportsPage().then((m) => ({ default: m.ReportsPage })));
const BenchmarkDetailPage = lazy(() => load.BenchmarksPage().then((m) => ({ default: m.BenchmarkDetailPage })));
const BenchmarksPage = lazy(() => load.BenchmarksPage().then((m) => ({ default: m.BenchmarksPage })));
const DisclosureTestPage = lazy(() => load.DisclosureTestPage().then((m) => ({ default: m.DisclosureTestPage })));
const RagPage = lazy(() => load.RagPage().then((m) => ({ default: m.RagPage })));
const AgentsPage = lazy(() => load.AgentsPage().then((m) => ({ default: m.AgentsPage })));
const SettingsPage = lazy(() => load.SettingsPage().then((m) => ({ default: m.SettingsPage })));
const HelpPage = lazy(() => load.HelpPage().then((m) => ({ default: m.HelpPage })));

/** Chunk needed for a path, so it can be fetched in parallel with the session check. */
const ROUTE_CHUNKS: [RegExp, () => Promise<unknown>][] = [
  [/^\/$/, load.OverviewPage], [/^\/scans\/new/, load.NewScanPage], [/^\/scans\/\d/, load.ScanDetailPage], [/^\/(scans|history)/, load.ScansPage],
  [/^\/findings/, load.FindingsPage], [/^\/review/, load.ReviewPages], [/^\/applications\/new/, load.AddApplicationPage], [/^\/applications\/\d/, load.ApplicationDetailPage],
  [/^\/applications/, load.ApplicationsPage], [/^\/tests/, load.TestLibraryPage], [/^\/reports/, load.ReportsPage], [/^\/benchmarks/, load.BenchmarksPage],
  [/^\/disclosure-test/, load.DisclosureTestPage], [/^\/rag/, load.RagPage], [/^\/agents/, load.AgentsPage], [/^\/settings/, load.SettingsPage], [/^\/help/, load.HelpPage], [/^\/admin\/users/, load.UsersPage],
  [/^\/admin\/(audit|outbox)/, load.AuditPages], [/^\/admin/, load.ConfigPages],
];
export function preloadRoute(path: string): void {
  ROUTE_CHUNKS.find(([re]) => re.test(path))?.[1]().catch(() => undefined);
}
/**
 * After sign-in, fetch the most used screens once the current screen has finished loading, so
 * the prefetch never competes with it for bandwidth (measured: an immediate prefetch slowed the
 * first screen by ~370 ms on a throttled connection). Skipped when the user asked to save data.
 */
let prefetched = false;
export function prefetchCommonScreens(): void {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (prefetched || conn?.saveData) return;
  prefetched = true;
  const run = () => [load.OverviewPage, load.ScansPage, load.FindingsPage, load.ScanDetailPage].forEach((f) => f().catch(() => undefined));
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
  const idle = () => (w.requestIdleCallback ? w.requestIdleCallback(run, { timeout: 10_000 }) : run());
  const later = () => window.setTimeout(idle, 3000);
  if (document.readyState === 'complete') later(); else window.addEventListener('load', later, { once: true });
}
preloadRoute(window.location.pathname);

/** Offline start: the session could not be checked, so explain that instead of showing sign-in. */
function Unreachable() {
  const { refresh } = useAuth();
  const [busy, setBusy] = useState(false);
  return <OfflineScreen retrying={busy} onRetry={async () => { setBusy(true); await refresh(); setBusy(false); }} />;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, unreachable } = useAuth();
  const location = useLocation();
  const signedIn = !!user;
  useEffect(() => { if (signedIn) prefetchCommonScreens(); }, [signedIn]);
  if (loading) return <div className="grid min-h-dvh place-items-center"><Spinner label="Loading PromptShield AI" /></div>;
  if (!user && unreachable) return <Unreachable />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading, unreachable } = useAuth();
  if (loading) return <div className="grid min-h-dvh place-items-center"><Spinner /></div>;
  if (!user && unreachable) return <Unreachable />;
  return user ? <Navigate to="/" replace /> : <>{children}</>;
}

/** UI convenience only: the backend independently rejects requests the role cannot make. */
function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user } = useAuth();
  return user && roles.includes(user.role) ? <>{children}</> : <AccessDeniedPage />;
}

const IMPLEMENTED = new Set(['/', '/admin/users', '/admin/audit', '/admin/outbox', '/help', '/applications', '/admin/providers', '/admin/settings', '/scans', '/tests', '/history', '/findings', '/reports', '/benchmarks', '/review', '/review/assigned', '/review/reviewed', '/review/history', '/rag', '/agents', '/disclosure-test']);

/** Routes for screens delivered in later phases, restricted to the roles whose navigation lists them. */
function pendingRoutes() {
  const byPath = new Map<string, Role[]>();
  (Object.keys(NAVIGATION) as Role[]).forEach((role) =>
    NAVIGATION[role].filter((i) => i.phase > CURRENT_PHASE && !IMPLEMENTED.has(i.to)).forEach((i) => byPath.set(i.to, [...(byPath.get(i.to) ?? []), role])),
  );
  return [...byPath.entries()].map(([path, roles]) => (
    <Route key={path} path={`${path.replace(/^\//, '')}/*`} element={<RequireRole roles={roles}><ModulePendingPage /></RequireRole>} />
  ));
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <UpdatePrompt />
          <Routes>
            <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
            <Route path="/register" element={<GuestOnly><RegisterPage /></GuestOnly>} />
            <Route path="/forgot-password" element={<GuestOnly><ForgotPasswordPage /></GuestOnly>} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route element={<RequireAuth><AppShell /></RequireAuth>}>
              <Route index element={<OverviewPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="help" element={<HelpPage />} />
              <Route path="admin/users" element={<RequireRole roles={['administrator']}><UsersPage /></RequireRole>} />
              <Route path="admin/audit" element={<RequireRole roles={['administrator']}><AuditLogPage /></RequireRole>} />
              <Route path="admin/outbox" element={<RequireRole roles={['administrator']}><OutboxPage /></RequireRole>} />
              <Route path="admin/providers" element={<RequireRole roles={['administrator']}><ProvidersPage /></RequireRole>} />
              <Route path="admin/settings" element={<RequireRole roles={['administrator']}><PlatformSettingsPage /></RequireRole>} />
              <Route path="applications" element={<RequireRole roles={['administrator', 'security_tester']}><ApplicationsPage /></RequireRole>} />
              <Route path="applications/new" element={<RequireRole roles={['administrator', 'security_tester']}><AddApplicationPage /></RequireRole>} />
              <Route path="applications/:id" element={<RequireRole roles={['administrator', 'security_tester', 'security_reviewer']}><ApplicationDetailPage /></RequireRole>} />
              <Route path="tests" element={<TestLibraryPage />} />
              <Route path="scans" element={<ScansPage />} />
              <Route path="history" element={<ScansPage history />} />
              <Route path="scans/new" element={<RequireRole roles={['administrator', 'security_tester']}><NewScanPage /></RequireRole>} />
              <Route path="scans/:id" element={<ScanDetailPage />} />
              <Route path="findings" element={<FindingsPage />} />
              <Route path="findings/:id" element={<FindingDetailPage />} />
              <Route path="review" element={<RequireRole roles={['administrator', 'security_reviewer']}><ReviewWorkspace key="queue" mode="queue" /></RequireRole>} />
              <Route path="review/assigned" element={<RequireRole roles={['administrator', 'security_reviewer']}><ReviewWorkspace key="assigned" mode="assigned" /></RequireRole>} />
              <Route path="review/reviewed" element={<RequireRole roles={['administrator', 'security_reviewer']}><ReviewWorkspace key="reviewed" mode="reviewed" /></RequireRole>} />
              <Route path="review/history" element={<RequireRole roles={['administrator', 'security_reviewer']}><ReviewHistoryPage /></RequireRole>} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="benchmarks" element={<BenchmarksPage />} />
              <Route path="benchmarks/:id" element={<BenchmarkDetailPage />} />
              <Route path="disclosure-test" element={<DisclosureTestPage />} />
              <Route path="rag" element={<RagPage />} />
              <Route path="agents" element={<AgentsPage />} />
              {pendingRoutes()}
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Mail, ScrollText, Search } from 'lucide-react';
import { adminService, type AuditQuery } from '../../services';
import type { ApiError } from '../../services/api';
import type { AuditEvent, DeliveryLog, OutboxMessage, Page } from '../../types';
import { PageHeader, Pagination } from '../../components/ui/PageHeader';
import { Alert, Badge, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { formatDateTime } from '../../utils/validation';

function EventRow({ e }: { e: AuditEvent }) {
  const [open, setOpen] = useState(false);
  const hasDetails = Object.keys(e.details ?? {}).length > 0;
  return (
    <li className="py-3">
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p className="text-sm">{e.message}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-subtle">
            <span className="mono">{e.event_type}</span>
            {e.actor_email && <span>by {e.actor_email}</span>}
            {e.entity_type && <span>{e.entity_type} #{e.entity_id}</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs text-fg-subtle">
          <Badge tone={e.outcome === 'success' ? 'pass' : 'fail'}>{e.outcome === 'success' ? 'Success' : 'Failure'}</Badge>
          <time dateTime={e.timestamp}>{formatDateTime(e.timestamp)}</time>
        </div>
      </div>
      {hasDetails && (
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="mt-1.5 inline-flex min-h-[32px] items-center gap-1 text-xs text-accent hover:underline">
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />} Details
        </button>
      )}
      {open && <pre className="mono mt-1.5 overflow-x-auto rounded-md border border-line bg-ink-950 p-3 text-fg-muted">{JSON.stringify({ ...e.details, request_id: e.request_id }, null, 2)}</pre>}
    </li>
  );
}

export function AuditLogPage() {
  const [query, setQuery] = useState<AuditQuery>({ q: '', event_type: '', outcome: '', date_from: '', date_to: '', page: 1, page_size: 25 });
  const [search, setSearch] = useState('');
  const [data, setData] = useState<(Page<AuditEvent> & { event_types: string[] }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await adminService.auditLogs(query)); } catch (e) { setError((e as ApiError).message); }
  }, [query]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = window.setTimeout(() => setQuery((q) => (q.q === search ? q : { ...q, q: search, page: 1 })), 300);
    return () => window.clearTimeout(t);
  }, [search]);
  const active = !!(query.q || query.event_type || query.outcome || query.date_from || query.date_to);
  return (
    <>
      <PageHeader title="Audit logs" description="Timestamped record of authentication, administration and assessment events. Secrets and credentials are never logged." breadcrumbs={[{ label: 'Administration' }, { label: 'Audit logs' }]}
        actions={<Button variant="secondary" onClick={load}>Refresh</Button>} />
      <Panel>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <label htmlFor="audit-search" className="sr-only">Search audit events</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
            <input id="audit-search" className="field pl-9" placeholder="Search message or user" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select aria-label="Event type" className="field" value={query.event_type} onChange={(e) => setQuery({ ...query, event_type: e.target.value, page: 1 })}>
            <option value="">All event types</option>{data?.event_types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select aria-label="Outcome" className="field" value={query.outcome} onChange={(e) => setQuery({ ...query, outcome: e.target.value as AuditQuery['outcome'], page: 1 })}>
            <option value="">All outcomes</option><option value="success">Success</option><option value="failure">Failure</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input aria-label="From date" type="date" className="field px-2" value={query.date_from} onChange={(e) => setQuery({ ...query, date_from: e.target.value, page: 1 })} />
            <input aria-label="To date" type="date" className="field px-2" value={query.date_to} onChange={(e) => setQuery({ ...query, date_to: e.target.value, page: 1 })} />
          </div>
        </div>
        {active && <Button variant="ghost" size="sm" className="mb-2" onClick={() => { setSearch(''); setQuery({ q: '', event_type: '', outcome: '', date_from: '', date_to: '', page: 1, page_size: 25 }); }}>Reset filters</Button>}
        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner label="Loading audit events" /> : data.items.length === 0 ? (
          <EmptyState title="No audit events match" icon={<ScrollText className="h-5 w-5" />}>Adjust the filters to widen the search.</EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-line">{data.items.map((e) => <EventRow key={e.id} e={e} />)}</ul>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(page) => setQuery({ ...query, page })} />
          </>
        )}
      </Panel>
    </>
  );
}

const DELIVERY: Record<OutboxMessage['status'], { label: string; tone: 'pass' | 'fail' | 'warn' | 'neutral' }> = {
  sent: { label: 'Sent', tone: 'pass' }, captured: { label: 'Captured by test relay (not delivered)', tone: 'warn' }, failed: { label: 'Failed', tone: 'fail' }, not_configured: { label: 'Not sent: e-mail not configured', tone: 'warn' }, queued: { label: 'Queued', tone: 'neutral' },
};
const TEMPLATE: Record<string, string> = { verify_email: 'Email verification', account_exists: 'Sign-up notice (account exists)', password_reset: 'Password reset', account_created: 'Account created', legacy: 'Earlier demo message' };

export function OutboxPage() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<(Page<OutboxMessage> & DeliveryLog) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await adminService.outbox(page)); } catch (e) { setError((e as ApiError).message); }
  }, [page]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <PageHeader title="Email delivery" description="Every account email the platform tried to send, with its real delivery status. Message contents are never stored." breadcrumbs={[{ label: 'Administration' }, { label: 'Email delivery' }]}
        actions={<Button variant="secondary" onClick={load}>Refresh</Button>} />
      {data && (
        <div className="mb-4">{data.mail.mode === 'test_relay'
          ? <Alert tone="warn" title="Email is in test mode (MAIL_TEST_RELAY)">SMTP {data.mail.host}:{data.mail.port} is a local test relay. Messages are captured there and do not reach real inboxes. Set a real SMTP provider and MAIL_TEST_RELAY=false to deliver email.</Alert>
          : data.mail.configured
          ? <Alert tone="success" title="Outgoing email is configured">SMTP {data.mail.host}:{data.mail.port} ({data.mail.security}) · From {data.mail.from}</Alert>
          : <Alert tone="warn" title="Outgoing email is not configured">Set SMTP_HOST, SMTP_PORT, SMTP_USERNAME, SMTP_PASSWORD (or SMTP_PASSWORD_FILE) and MAIL_FROM. Until then, verification and reset emails are recorded as not sent, and new users cannot verify their accounts.</Alert>}</div>
      )}
      <Panel title={data ? `${data.total} message${data.total === 1 ? '' : 's'}` : undefined}
        description={data && Object.keys(data.by_status).length ? Object.entries(data.by_status).map(([k, v]) => `${v} ${DELIVERY[k as OutboxMessage['status']]?.label.toLowerCase() ?? k}`).join(' · ') : undefined}>
        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner label="Loading delivery log" /> : data.items.length === 0 ? (
          <EmptyState title="No email has been sent yet" icon={<Mail className="h-5 w-5" />}>Entries appear when someone signs up, verifies an account or requests a password reset.</EmptyState>
        ) : (
          <>
            <ul className="space-y-3">
              {data.items.map((m) => (
                <li key={m.id} className="rounded-lg border border-line bg-ink-850 p-3.5">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <p className="flex flex-wrap items-center gap-2 font-medium"><span className="[overflow-wrap:anywhere]">{TEMPLATE[m.template] ?? m.template}</span><Badge tone={DELIVERY[m.status]?.tone}>{DELIVERY[m.status]?.label ?? m.status}</Badge></p>
                    <time className="text-xs text-fg-subtle" dateTime={m.created_at}>{formatDateTime(m.created_at)}</time>
                  </div>
                  <p className="mono mt-0.5 text-fg-muted [overflow-wrap:anywhere]">To: {m.recipient_email}</p>
                  <p className="mt-0.5 text-sm text-fg-muted [overflow-wrap:anywhere]">{m.subject}{m.sent_at ? ` · delivered ${formatDateTime(m.sent_at)}` : ''}{m.attempts > 1 ? ` · ${m.attempts} attempts` : ''}</p>
                  {m.error && <p className="mt-1 text-sm text-out-fail">{m.error}</p>}
                </li>
              ))}
            </ul>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
          </>
        )}
      </Panel>
    </>
  );
}

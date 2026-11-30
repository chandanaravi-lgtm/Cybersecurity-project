import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Pencil, Plus, Search, Trash2, UserX } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { userService, type UserQuery } from '../../services';
import type { ApiError } from '../../services/api';
import type { Page, Role, User } from '../../types';
import { ROLE_LABELS } from '../../types';
import { PageHeader, Pagination } from '../../components/ui/PageHeader';
import { Badge, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { PasswordField, SelectField, TextField } from '../../components/ui/Fields';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { formatDateTime, passwordProblem } from '../../utils/validation';

const ROLES: Role[] = ['administrator', 'security_tester', 'security_reviewer'];

function StatusBadge({ status }: { status: User['account_status'] }) {
  return status === 'active' ? <Badge tone="pass">Active</Badge> : <Badge tone="error">Inactive</Badge>;
}

function UserForm({ user, onDone, onCancel }: { user?: User; onDone: (msg: string) => void; onCancel: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: user?.name ?? '', email: user?.email ?? '', password: '', role: (user?.role ?? 'security_tester') as Role, account_status: user?.account_status ?? 'active' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const next: Record<string, string> = {};
    if (form.name.trim().length < 2) next.name = 'Enter at least 2 characters.';
    if (!user) {
      if (!/^\S+@\S+\.\S+$/.test(form.email)) next.email = 'Enter a valid email address.';
      const p = passwordProblem(form.password);
      if (p) next.password = p;
    }
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      if (user) {
        await userService.update(user.id, { name: form.name.trim(), role: form.role, account_status: form.account_status as User['account_status'] });
        onDone(`Updated ${form.email}. Role or status changes sign the user out of existing sessions.`);
      } else {
        await userService.create({ name: form.name.trim(), email: form.email.trim(), password: form.password, role: form.role });
        onDone(`Created ${form.email} as ${ROLE_LABELS[form.role]}.`);
      }
    } catch (err) {
      const ae = err as ApiError;
      setErrors({ email: ae.fieldError('email') ?? '', password: ae.fieldError('password') ?? '' });
      toast('error', ae.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <TextField label="Full name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name || undefined} />
      <TextField label="Email" type="email" required disabled={!!user} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} error={errors.email || undefined} hint={user ? 'Email addresses cannot be changed.' : undefined} />
      {!user && <PasswordField label="Initial password" required autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} error={errors.password || undefined} hint="Share it securely; the user should change it after signing in." />}
      <SelectField label="Role" required value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })} hint="Permissions are enforced by the backend for every request.">
        {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
      </SelectField>
      {user && (
        <SelectField label="Account status" value={form.account_status} onChange={(e) => setForm({ ...form, account_status: e.target.value as User['account_status'] })}>
          <option value="active">Active</option>
          <option value="inactive">Inactive (cannot sign in)</option>
        </SelectField>
      )}
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy}>{user ? 'Save changes' : 'Create user'}</Button>
      </div>
    </form>
  );
}

export function UsersPage() {
  const { user: me } = useAuth();
  const toast = useToast();
  const online = useOnline();
  const [query, setQuery] = useState<UserQuery>({ q: '', role: '', status: '', sort: 'created_at', order: 'desc', page: 1, page_size: 10 });
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Page<User> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [deleting, setDeleting] = useState<User | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try { setData(await userService.list(query)); } catch (e) { setError((e as ApiError).message); }
  }, [query]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = window.setTimeout(() => setQuery((q) => (q.q === search ? q : { ...q, q: search, page: 1 })), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const done = (msg: string) => { setEditing(null); toast('success', msg); load(); };
  const doDelete = async () => {
    if (!deleting) return;
    setBusyDelete(true);
    try { await userService.remove(deleting.id); toast('success', `Deleted ${deleting.email}.`); setDeleting(null); load(); }
    catch (e) { toast('error', (e as ApiError).message); }
    finally { setBusyDelete(false); }
  };
  const filtersActive = !!(query.q || query.role || query.status);

  return (
    <>
      <PageHeader title="Users & roles" description="Create accounts, assign roles and activate or deactivate access." breadcrumbs={[{ label: 'Administration' }, { label: 'Users & roles' }]}
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')} disabled={!online}>Add user</Button>} />
      <Panel>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
          <div className="relative">
            <label htmlFor="user-search" className="sr-only">Search users</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
            <input id="user-search" className="field pl-9" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select aria-label="Filter by role" className="field" value={query.role} onChange={(e) => setQuery({ ...query, role: e.target.value as Role | '', page: 1 })}>
            <option value="">All roles</option>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
          <select aria-label="Filter by status" className="field" value={query.status} onChange={(e) => setQuery({ ...query, status: e.target.value as UserQuery['status'], page: 1 })}>
            <option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
          <select aria-label="Sort users" className="field" value={`${query.sort}:${query.order}`} onChange={(e) => { const [sort, order] = e.target.value.split(':'); setQuery({ ...query, sort: sort as UserQuery['sort'], order: order as 'asc' | 'desc' }); }}>
            <option value="created_at:desc">Newest first</option><option value="created_at:asc">Oldest first</option>
            <option value="name:asc">Name A-Z</option><option value="email:asc">Email A-Z</option><option value="role:asc">Role</option>
          </select>
        </div>
        {filtersActive && <Button variant="ghost" size="sm" className="mb-3" onClick={() => { setSearch(''); setQuery({ ...query, q: '', role: '', status: '', page: 1 }); }}>Reset filters</Button>}

        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner label="Loading users" /> : data.items.length === 0 ? (
          <EmptyState title="No users match these filters" icon={<UserX className="h-5 w-5" />}>Change the search or filters to see more accounts.</EmptyState>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-xs uppercase tracking-wide text-fg-subtle">
                  <tr><th scope="col" className="py-2.5 pr-3 font-medium">Name</th><th scope="col" className="px-3 font-medium">Email</th><th scope="col" className="px-3 font-medium">Role</th><th scope="col" className="px-3 font-medium">Status</th><th scope="col" className="px-3 font-medium">Created</th><th scope="col" className="pl-3 text-right font-medium">Actions</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.items.map((u) => (
                    <tr key={u.id} className="hover:bg-ink-750/50">
                      <td className="py-3 pr-3 font-medium">{u.name}{u.id === me?.id && <span className="ml-2 text-xs text-fg-subtle">(you)</span>}</td>
                      <td className="mono px-3 text-fg-muted">{u.email}</td>
                      <td className="px-3"><Badge tone={u.role === 'administrator' ? 'ai' : u.role === 'security_reviewer' ? 'accent' : 'neutral'}>{ROLE_LABELS[u.role]}</Badge></td>
                      <td className="px-3"><StatusBadge status={u.account_status} /></td>
                      <td className="px-3 text-fg-muted">{formatDateTime(u.created_at)}</td>
                      <td className="pl-3"><div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" icon={<Pencil className="h-4 w-4" />} aria-label={`Edit ${u.email}`} onClick={() => setEditing(u)} disabled={!online} />
                        <Button variant="ghost" size="sm" icon={<Trash2 className="h-4 w-4" />} aria-label={`Delete ${u.email}`} onClick={() => setDeleting(u)} disabled={!online || u.id === me?.id} />
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="space-y-3 md:hidden">
              {data.items.map((u) => (
                <li key={u.id} className="rounded-lg border border-line bg-ink-850 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><p className="truncate font-medium">{u.name}{u.id === me?.id && <span className="ml-1 text-xs text-fg-subtle">(you)</span>}</p><p className="mono truncate text-fg-muted">{u.email}</p></div>
                    <StatusBadge status={u.account_status} />
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <Badge tone={u.role === 'administrator' ? 'ai' : u.role === 'security_reviewer' ? 'accent' : 'neutral'}>{ROLE_LABELS[u.role]}</Badge>
                    <div className="flex gap-2">
                      <Button variant="secondary" size="sm" icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(u)} disabled={!online}>Edit</Button>
                      <Button variant="danger" size="sm" icon={<Trash2 className="h-4 w-4" />} aria-label={`Delete ${u.email}`} onClick={() => setDeleting(u)} disabled={!online || u.id === me?.id} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(page) => setQuery({ ...query, page })} />
          </>
        )}
      </Panel>

      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add user' : 'Edit user'}>
        {editing !== null && <UserForm user={editing === 'new' ? undefined : editing} onDone={done} onCancel={() => setEditing(null)} />}
      </Dialog>
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={doDelete} busy={busyDelete} danger confirmLabel="Delete user" title="Delete this user?"
        message={<>This permanently removes <span className="mono">{deleting?.email}</span>. Users who own assessment records cannot be deleted; deactivate them instead.</>} />
    </>
  );
}

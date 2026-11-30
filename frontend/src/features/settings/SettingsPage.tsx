import { useState, type FormEvent } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { authService } from '../../services';
import type { ApiError } from '../../services/api';
import { ROLE_LABELS } from '../../types';
import { PageHeader } from '../../components/ui/PageHeader';
import { Alert, Badge, Panel } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { DownloadButton } from '../../components/ui/DownloadButton';
import { PasswordField, TextField } from '../../components/ui/Fields';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { passwordProblem } from '../../utils/validation';

function ProfileForm() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const online = useOnline();
  const [name, setName] = useState(user?.name ?? '');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (name.trim().length < 2) return setError('Enter at least 2 characters.');
    setError(undefined);
    setBusy(true);
    try { setUser(await authService.updateProfile({ name: name.trim() })); toast('success', 'Profile saved.'); }
    catch (err) { toast('error', (err as ApiError).message); }
    finally { setBusy(false); }
  };
  if (!user) return null;
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <TextField label="Full name" required value={name} onChange={(e) => setName(e.target.value)} error={error} />
      <TextField label="Email" value={user.email} disabled hint="Contact an administrator to change your email." />
      <div className="flex items-center gap-2 text-sm"><span className="text-fg-muted">Role:</span><Badge tone="ai">{ROLE_LABELS[user.role]}</Badge></div>
      <Button type="submit" loading={busy} disabled={!online || name.trim() === user.name}>Save profile</Button>
    </form>
  );
}

function PasswordForm() {
  const toast = useToast();
  const online = useOnline();
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const errs: Record<string, string> = {};
    if (!form.current) errs.current = 'Enter your current password.';
    const p = passwordProblem(form.next);
    if (p) errs.next = p;
    if (form.next !== form.confirm) errs.confirm = 'Passwords do not match.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const r = await authService.changePassword(form.current, form.next);
      toast('success', r.message);
      setForm({ current: '', next: '', confirm: '' });
    } catch (err) {
      const ae = err as ApiError;
      setErrors({ current: ae.fieldError('current_password') ?? '', next: ae.fieldError('new_password') ?? '' });
      toast('error', ae.message);
    } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <PasswordField label="Current password" autoComplete="current-password" required value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} error={errors.current || undefined} />
      <PasswordField label="New password" autoComplete="new-password" required value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} error={errors.next || undefined} hint="At least 10 characters, including letters and numbers." />
      <PasswordField label="Confirm new password" autoComplete="new-password" required value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} error={errors.confirm || undefined} />
      <Button type="submit" loading={busy} disabled={!online}>Change password</Button>
    </form>
  );
}

export function SettingsPage() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title="Account settings" description="Manage your profile and sign-in security." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Profile"><ProfileForm /></Panel>
        <Panel title="Password" description="Changing your password signs out your other sessions.">
          <PasswordForm />
        </Panel>
        <Panel title="Session and privacy" className="lg:col-span-2">
          <Alert tone="info">Your session is held in a secure, HttpOnly cookie that scripts cannot read. Server responses are marked no-store, and signing out clears cached data on this device.</Alert>
        </Panel>
        {user?.is_owner && (
          <Panel title="Project owner: demonstration accounts" className="lg:col-span-2"
            description="The initial passwords of the Administrator, Security Tester and Security Reviewer demonstration accounts. Only your verified owner account can download this file.">
            <div className="space-y-3">
              <Alert tone="warn" title="Keep this file private">Do not commit, share or publish it. Change the demonstration passwords after first sign-in. Every download is recorded in the audit log.</Alert>
              <DownloadButton path="/owner/demo-accounts" filename="promptshield-demo-accounts.md" label="Download account information file" variant="secondary" />
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}

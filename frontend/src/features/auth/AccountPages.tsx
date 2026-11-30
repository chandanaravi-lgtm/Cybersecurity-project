import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { authService } from '../../services';
import { ApiError } from '../../services/api';
import { useOnline } from '../../hooks/useOnline';
import { Button } from '../../components/ui/Button';
import { PasswordField, TextField } from '../../components/ui/Fields';
import { Alert } from '../../components/ui/Feedback';
import { AuthLayout } from './AuthLayout';
import { passwordProblem } from '../../utils/validation';

/**
 * Read the single-use token from an e-mailed link. Links carry it in the URL fragment (never sent to
 * servers); the query form is accepted for older links. It is then removed from the address bar
 * and browser history so it cannot leak through history, bookmarks or the Referer header.
 */
function useLinkToken(): string {
  const read = () => {
    const fromHash = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token');
    const fromQuery = new URLSearchParams(window.location.search).get('token');
    return fromHash ?? fromQuery ?? '';
  };
  const [token, setToken] = useState(read);
  useEffect(() => {
    // Opening another link in the same tab only changes the fragment: pick up the new token.
    const onHash = () => { const t = read(); if (t) setToken(t); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (token && (window.location.hash || window.location.search)) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, [token]);
  return token;
}

function ResendVerification({ initialEmail = '' }: { initialEmail?: string }) {
  const online = useOnline();
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setMsg({ tone: 'error', text: 'Enter a valid email address.' });
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'success', text: (await authService.resendVerification(email.trim())).message }); }
    catch (err) { setMsg({ tone: 'error', text: (err as ApiError).message }); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={send} noValidate className="space-y-3 rounded-lg border border-line bg-ink-850 p-4">
      <p className="text-sm font-medium">Need a new verification link?</p>
      <TextField label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Button type="submit" variant="secondary" className="w-full" loading={busy} disabled={!online}>Send a new link</Button>
    </form>
  );
}

/** Tells the user, before they wait for an email, when this server cannot deliver to real inboxes.
 * The answer is the same for every address, so it reveals nothing about accounts. */
function MailDeliveryNotice() {
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => { authService.mailStatus().then((m) => setNotice(m.delivers ? null : m.notice)).catch(() => setNotice(null)); }, []);
  return notice ? <Alert tone="warn" title="Email will not reach your inbox">{notice}</Alert> : null;
}

export function RegisterPage() {
  const online = useOnline();
  const [sent, setSent] = useState<{ email: string; message: string; configured: boolean } | null>(null);
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const next: Record<string, string> = {};
    if (form.name.trim().length < 2) next.name = 'Enter your name (at least 2 characters).';
    if (!/^\S+@\S+\.\S+$/.test(form.email)) next.email = 'Enter a valid email address.';
    const pw = passwordProblem(form.password);
    if (pw) next.password = pw;
    if (form.confirm !== form.password) next.confirm = 'Passwords do not match.';
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const r = await authService.register(form.name.trim(), form.email.trim(), form.password);
      setSent({ email: form.email.trim(), message: r.message, configured: r.email_delivery_configured });
      setForm({ ...form, password: '', confirm: '' });
    } catch (err) {
      const ae = err as ApiError;
      setFormError(ae.message);
      setErrors({ name: ae.fieldError('name') ?? '', email: ae.fieldError('email') ?? '', password: ae.fieldError('password') ?? '' });
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <AuthLayout title="Check your email" subtitle="Your account is created only after you confirm your email address.">
        <div className="space-y-4">
          <Alert tone="success">{sent.message}</Alert>
          <MailDeliveryNotice />
          <p className="text-sm text-fg-muted">Didn&apos;t get it? Check your spam folder, then request a new link. Each new link replaces the previous one.</p>
          <ResendVerification initialEmail={sent.email} />
          <Link to="/login" className="block text-center text-sm text-accent hover:underline">Back to sign in</Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Create an account" subtitle="New accounts start with the Security Tester role. You will confirm your email address before the account is created.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextField label="Full name" autoComplete="name" required value={form.name} onChange={set('name')} error={errors.name || undefined} />
        <TextField label="Email" type="email" autoComplete="email" required value={form.email} onChange={set('email')} error={errors.email || undefined} />
        <PasswordField label="Password" autoComplete="new-password" required value={form.password} onChange={set('password')} error={errors.password || undefined} hint="At least 10 characters, including letters and numbers." />
        <PasswordField label="Confirm password" autoComplete="new-password" required value={form.confirm} onChange={set('confirm')} error={errors.confirm || undefined} />
        <Button type="submit" className="w-full" loading={busy} disabled={!online}>Create account</Button>
        <p className="text-center text-sm text-fg-muted">Already registered? <Link to="/login" className="text-accent hover:underline">Sign in</Link></p>
      </form>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const online = useOnline();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('Enter a valid email address.');
    setError(undefined);
    setFormError(null);
    setBusy(true);
    try {
      setDone((await authService.forgotPassword(email.trim())).message);
    } catch (err) {
      setFormError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout title="Reset your password" subtitle="Enter the email address for your account.">
      {done ? (
        <div className="space-y-4">
          <Alert tone="success">{done}</Alert>
          <MailDeliveryNotice />
          <p className="text-sm text-fg-muted">The link expires in 30 minutes and can be used once. If it doesn&apos;t arrive within a few minutes, check your spam folder or request it again.</p>
          <Link to="/login" className="inline-block text-sm text-accent hover:underline">Back to sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}
          <MailDeliveryNotice />
          <TextField label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} error={error} />
          <Button type="submit" className="w-full" loading={busy} disabled={!online}>Send reset link</Button>
          <Link to="/login" className="block text-center text-sm text-accent hover:underline">Back to sign in</Link>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const online = useOnline();
  const token = useLinkToken();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ pw?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const next: typeof errors = {};
    const p = passwordProblem(pw);
    if (p) next.pw = p;
    if (pw !== confirm) next.confirm = 'Passwords do not match.';
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const r = await authService.resetPassword(token, pw);
      navigate('/login', { replace: true, state: { notice: r.message } });
    } catch (err) {
      setFormError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  if (!token) {
    return (
      <AuthLayout title="Reset link missing">
        <Alert tone="error">This page needs the reset link from your email. Request a new link to continue.</Alert>
        <Link to="/forgot-password" className="mt-4 inline-block text-sm text-accent hover:underline">Request a new link</Link>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Choose a new password" subtitle="Reset links are single-use and expire after 30 minutes. Other sessions will be signed out.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError} <Link to="/forgot-password" className="underline">Request a new link</Link></Alert>}
        <PasswordField label="New password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} error={errors.pw} hint="At least 10 characters, including letters and numbers." />
        <PasswordField label="Confirm new password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        <Button type="submit" className="w-full" loading={busy} disabled={!online}>Reset password</Button>
      </form>
    </AuthLayout>
  );
}

type VerifyState = { kind: 'verifying' } | { kind: 'done'; message: string } | { kind: 'error'; code: string; message: string };

export function VerifyEmailPage() {
  const token = useLinkToken();
  const submitted = useRef<string | null>(null);
  const [state, setState] = useState<VerifyState>({ kind: 'verifying' });
  useEffect(() => {
    if (!token || submitted.current === token) return;
    submitted.current = token; // each link is single-use: never submit the same token twice (StrictMode runs effects twice)
    setState({ kind: 'verifying' });
    authService.verifyEmail(token)
      .then((r) => setState({ kind: 'done', message: r.message }))
      .catch((err: ApiError) => setState({ kind: 'error', code: err.code, message: err.message }));
  }, [token]);
  if (!token) {
    return (
      <AuthLayout title="Verification link missing">
        <div className="space-y-4"><Alert tone="error">Open the verification link from your email. If it has expired, request a new one.</Alert><ResendVerification /></div>
      </AuthLayout>
    );
  }
  if (state.kind === 'verifying') return <AuthLayout title="Confirming your email address"><p className="text-sm text-fg-muted" role="status">Checking your verification link…</p></AuthLayout>;
  if (state.kind === 'done') {
    return (
      <AuthLayout title="Email confirmed">
        <div className="space-y-4"><Alert tone="success">{state.message}</Alert>
          <Link to="/login" state={{ notice: 'Your account is active. Sign in to continue.' }} className="block"><Button className="w-full">Sign in</Button></Link></div>
      </AuthLayout>
    );
  }
  const used = state.code === 'verification_already_used';
  return (
    <AuthLayout title={used ? 'Link already used' : 'This link cannot be used'}>
      <div className="space-y-4">
        <Alert tone={used ? 'info' : 'error'}>{state.message}</Alert>
        {used ? <Link to="/login" className="block"><Button className="w-full">Sign in</Button></Link> : <ResendVerification />}
      </div>
    </AuthLayout>
  );
}

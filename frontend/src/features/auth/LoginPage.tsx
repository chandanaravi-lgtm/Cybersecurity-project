import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LogIn } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useOnline } from '../../hooks/useOnline';
import { ApiError } from '../../services/api';
import { Button } from '../../components/ui/Button';
import { PasswordField, TextField } from '../../components/ui/Fields';
import { Alert } from '../../components/ui/Feedback';
import { AuthLayout } from './AuthLayout';

export function LoginPage() {
  const { login, sessionExpired } = useAuth();
  const online = useOnline();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const notice = (location.state as { notice?: string } | null)?.notice;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const next: typeof errors = {};
    if (!/^\S+@\S+\.\S+$/.test(email)) next.email = 'Enter a valid email address.';
    if (!password) next.password = 'Enter your password.';
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await login(email.trim(), password);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== '/login' ? from : '/', { replace: true });
    } catch (err) {
      const e2 = err as ApiError;
      setFormError(e2.message);
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout title="Sign in" subtitle="Use your PromptShield AI account to continue.">
      <div className="space-y-4">
        {sessionExpired && <Alert tone="warn" title="Session expired">Your session ended. Sign in again to continue.</Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}
        {formError && <Alert tone="error">{formError}</Alert>}
        {!online && <Alert tone="warn">You are offline. Signing in requires a connection.</Alert>}
        <form onSubmit={submit} noValidate className="space-y-4">
          <TextField label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
          <PasswordField label="Password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
          <div className="flex justify-end text-sm"><Link to="/forgot-password" className="text-accent hover:underline">Forgot password?</Link></div>
          <Button type="submit" className="w-full" loading={busy} disabled={!online} icon={<LogIn className="h-4 w-4" />}>Sign in</Button>
        </form>
        <p className="text-center text-sm text-fg-muted">New here? <Link to="/register" className="text-accent hover:underline">Create an account</Link></p>
      </div>
    </AuthLayout>
  );
}

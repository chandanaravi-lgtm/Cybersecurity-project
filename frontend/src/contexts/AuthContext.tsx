import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, onUnauthorized } from '../services/api';
import { authService } from '../services';
import type { User } from '../types';

interface AuthState {
  user: User | null;
  loading: boolean;
  sessionExpired: boolean;
  /** The session could not be checked because the server was unreachable (offline start). */
  unreachable: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (u: User) => void;
  can: (permission: string) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

/** Removes any user-specific data the browser may hold (PWA privacy on logout / account switch). */
async function clearUserCaches() {
  try {
    sessionStorage.clear();
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !k.startsWith('psai-shell')).map((k) => caches.delete(k)));
    }
  } catch {
    /* best effort */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [unreachable, setUnreachable] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const s = await authService.session();
      setUnreachable(false);
      setUser(s.user);
      if (!s.user && s.reason === 'session_expired') setSessionExpired(true);
    } catch (e) {
      // A network failure is not "signed out": keep any user and report the server as unreachable.
      if (e instanceof ApiError && e.status === 0) setUnreachable(true);
      else setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Retry the session check as soon as the connection returns.
    const retry = () => { if (unreachable) refresh(); };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [unreachable, refresh]);

  useEffect(() => {
    refresh();
    onUnauthorized(() => {
      setUser((prev) => {
        if (prev) setSessionExpired(true);
        return null;
      });
    });
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    await clearUserCaches();
    const u = await authService.login(email, password);
    setSessionExpired(false);
    setUser(u);
    return u;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      await clearUserCaches();
      setUser(null);
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({ user, loading, sessionExpired, unreachable, login, logout, refresh, setUser, can: (p) => !!user?.permissions?.includes(p) }),
    [user, loading, sessionExpired, unreachable, login, logout, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

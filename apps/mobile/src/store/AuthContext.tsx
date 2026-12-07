import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { MobileApiError, onTokenRefreshed, request, register as registerApi, type User } from '../lib/api';
import { clearAuth, loadAuth, saveAuth, saveUser } from '../lib/auth';
import { loadSavedApiUrl, loadSavedLocation } from '../lib/config';

type AuthContextValue = {
  loading: boolean;
  token: string;
  user: User | null;
  offlineError: string;
  login: (email: string, password: string) => Promise<User>;
  register: (username: string, email: string, password: string) => Promise<User>;
  refreshMe: () => Promise<User>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState('');
  const [user, setUser] = useState<User | null>(null);
  const [offlineError, setOfflineError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        await Promise.all([loadSavedApiUrl(), loadSavedLocation()]);
        const stored = await loadAuth();
        if (!stored) return;
        try {
          const me = await request<User>('/auth/me', { timeoutMs: 6000 }, stored.access);
          setToken(stored.access);
          setUser(me);
          setOfflineError('');
          await saveUser(me);
        } catch (err) {
          // Only drop saved credentials when the server explicitly rejects them.
          // If the LAN server is temporarily unreachable, preserve the session so
          // the user can fix the API URL in Profile without having to re-login.
          if (err instanceof MobileApiError && (err.status === 401 || err.status === 403)) {
            await clearAuth();
          } else if (stored.user) {
            setToken(stored.access);
            setUser(stored.user);
            setOfflineError(err instanceof Error ? err.message : 'Нет связи с сервером API');
          }
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    onTokenRefreshed((next) => setToken(next));
    return () => onTokenRefreshed(null);
  }, []);

  async function login(email: string, password: string) {
    const result = await request<{ access_token: string; refresh_token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: email.trim(), password }),
    });
    const me = await request<User>('/auth/me', {}, result.access_token);
    await saveAuth(result.access_token, result.refresh_token, me);
    setToken(result.access_token);
    setUser(me);
    setOfflineError('');
    return me;
  }

  async function register(username: string, email: string, password: string) {
    const result = await registerApi(username, email, password);
    const me = await request<User>('/auth/me', {}, result.access_token);
    await saveAuth(result.access_token, result.refresh_token, me);
    setToken(result.access_token);
    setUser(me);
    setOfflineError('');
    return me;
  }

  async function refreshMe() {
    if (!token) throw new Error('Not authenticated');
    const me = await request<User>('/auth/me', {}, token);
    setUser(me);
    setOfflineError('');
    await saveUser(me);
    return me;
  }

  async function logout() {
    await clearAuth();
    setToken('');
    setUser(null);
    setOfflineError('');
  }

  const value = useMemo(
    () => ({ loading, token, user, offlineError, login, register, refreshMe, logout }),
    [loading, token, user, offlineError],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

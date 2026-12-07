import * as SecureStore from 'expo-secure-store';
import { getApiUrl } from './config';
import type { User } from './api';

const TOKEN_KEY = 'movie_match_access';
const REFRESH_KEY = 'movie_match_refresh';
const USER_KEY = 'movie_match_user';

let inflightRefresh: Promise<string> | null = null;

export async function refreshAccessToken(): Promise<string> {
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    const refresh = await SecureStore.getItemAsync(REFRESH_KEY);
    if (!refresh) throw new Error('No refresh token');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`${getApiUrl()}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refresh }),
        signal: controller.signal,
      });
      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      if (!res.ok) {
        const detail =
          typeof body === 'object' && body && 'detail' in body
            ? String((body as { detail: unknown }).detail)
            : `HTTP ${res.status}`;
        throw new Error(detail);
      }
      const result = body as { access_token: string; refresh_token: string };
      await SecureStore.setItemAsync(TOKEN_KEY, result.access_token);
      await SecureStore.setItemAsync(REFRESH_KEY, result.refresh_token);
      return result.access_token;
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    inflightRefresh = null;
  });

  return inflightRefresh;
}

export async function saveAuth(access: string, refresh: string, user: User) {
  await Promise.all([
    SecureStore.setItemAsync(TOKEN_KEY, access),
    SecureStore.setItemAsync(REFRESH_KEY, refresh),
    SecureStore.setItemAsync(USER_KEY, JSON.stringify(user)),
  ]);
}

export async function loadAuth(): Promise<{ access: string; refresh: string; user: User | null } | null> {
  const access = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!access) return null;
  const refresh = await SecureStore.getItemAsync(REFRESH_KEY);
  const raw = await SecureStore.getItemAsync(USER_KEY);
  let user: User | null = null;
  if (raw) {
    try {
      user = JSON.parse(raw) as User;
    } catch {
      user = null;
    }
  }
  return { access, refresh: refresh ?? '', user };
}

export async function saveUser(user: User) {
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user));
}

export async function clearAuth() {
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY),
    SecureStore.deleteItemAsync(REFRESH_KEY),
    SecureStore.deleteItemAsync(USER_KEY),
  ]);
}

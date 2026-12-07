import { getApiUrl, type SavedLocation } from './config';
import { refreshAccessToken } from './auth';

let tokenRefreshedListener: ((token: string) => void) | null = null;

export function onTokenRefreshed(listener: ((token: string) => void) | null) {
  tokenRefreshedListener = listener;
}

export class MobileApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly isNetwork = false,
  ) {
    super(message);
    this.name = 'MobileApiError';
  }
}

export type SearchMode = 'movies' | 'restaurants' | 'entertainment';
export type User = { id: string; username: string; email: string; birth_date: string | null };
export type RoomMember = { user_id: string; username: string; role: 'OWNER' | 'MEMBER'; is_ready: boolean; joined_at: string };
export type Room = {
  id: string;
  name: string;
  code: string;
  owner_id: string;
  status: string;
  task?: SearchMode;
  created_at: string;
  members: RoomMember[];
  active_session_id?: string | null;
};
export type Genre = { id: string; name: string };
export type Movie = {
  id: string;
  title: string;
  overview: string | null;
  release_date: string | null;
  poster_url: string | null;
  backdrop_url: string | null;
  popularity: number | null;
  vote_average: number | null;
  vote_count: number | null;
  is_adult: boolean;
  trailer_url: string | null;
  genres: Genre[];
};
export type Place = {
  id: string;
  category: 'RESTAURANT' | 'ENTERTAINMENT';
  name: string;
  address: string | null;
  city: string | null;
  latitude: number;
  longitude: number;
  rating: number | null;
  price_level: string | null;
  phone: string | null;
  website: string | null;
  opening_hours: string | null;
  cuisine: string | null;
  image_url: string | null;
  cover_url?: string | null;
  tags: string[];
};
export type Session = { id: string; room_id: string; status: string; created_at: string; started_at?: string | null; finished_at?: string | null };
export type Match = { id: string; session_id: string; movie_id: string; created_at: string; started_at?: string | null; finished_at?: string | null };
export type SessionMatch = {
  kind: 'movie' | 'place';
  match_id: string;
  created_at: string;
  category?: string | null;
  movie?: Movie | null;
  place?: Place | null;
};
export type HistoryItem = {
  room_id: string;
  room_name: string;
  room_code: string;
  room_status: string;
  room_task?: SearchMode;
  created_at: string;
  member_count: number;
  matched_movies: Movie[];
  matched_places?: Place[];
};

export const PRESET_CITIES: SavedLocation[] = [
  { city: 'Москва', latitude: 55.7558, longitude: 37.6173 },
  { city: 'Санкт-Петербург', latitude: 59.9343, longitude: 30.3351 },
  { city: 'Казань', latitude: 55.7961, longitude: 49.1064 },
  { city: 'Екатеринбург', latitude: 56.8389, longitude: 60.6057 },
  { city: 'Новосибирск', latitude: 55.0084, longitude: 82.9357 },
  { city: 'Минск', latitude: 53.9006, longitude: 27.559 },
];

export async function geocodeCityMobile(query: string): Promise<SavedLocation | null> {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return null;
  const preset = PRESET_CITIES.find((c) => c.city.toLowerCase() === normalized);
  if (preset) return preset;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query.trim())}&format=jsonv2&limit=1&accept-language=ru`,
      { headers: { 'User-Agent': 'TasteSyncMobile/2.0' }, signal: controller.signal }
    );
    if (!res.ok) return null;
    const items = (await res.json()) as Array<{ lat?: string; lon?: string; name?: string; display_name?: string }>;
    const first = items[0];
    if (!first || !first.lat || !first.lon) return null;
    const lat = Number(first.lat);
    const lon = Number(first.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const city = (first.name || first.display_name?.split(',')[0] || query).trim();
    return { city, latitude: lat, longitude: lon };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const KNOWN_VALIDATION_MESSAGES: Record<string, string> = {
  'Field required': 'поле не заполнено',
  'String should have at least 1 character': 'строка не должна быть пустой',
  'String should have at least 3 characters': 'минимум 3 символа',
  'String should have at least 8 characters': 'минимум 8 символов',
  'String should have at most 128 characters': 'значение слишком длинное',
};

function formatApiDetail(body: unknown): string {
  if (typeof body !== 'object' || body === null || !('detail' in body)) {
    return '';
  }
  const detail = (body as { detail: unknown }).detail;
  if (!Array.isArray(detail)) return String(detail);
  return detail
    .map((item) => {
      if (typeof item !== 'object' || item === null) return '';
      const { loc, msg } = item as { loc?: unknown; msg?: unknown };
      const field = (Array.isArray(loc) ? loc.filter((part) => part !== 'body') : [])
        .map(String)
        .join('.');
      const rawMsg = typeof msg === 'string' ? msg : '';
      const message = KNOWN_VALIDATION_MESSAGES[rawMsg] ?? rawMsg;
      return field ? `${field}: ${message}` : message;
    })
    .filter(Boolean)
    .join(' · ');
}

export async function request<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {},
  token?: string,
): Promise<T> {
  const { timeoutMs = 12000, ...fetchOptions } = options;

  const doFetch = async (authToken?: string): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = new Headers(fetchOptions.headers);
      if (fetchOptions.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
      if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
      return await fetch(`${getApiUrl()}${path}`, { ...fetchOptions, headers, signal: controller.signal });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      throw new MobileApiError(
        isAbort
          ? 'Сервер не отвечает (таймаут). Проверьте адрес API и подключение к Wi-Fi.'
          : 'Нет связи с сервером API. Проверьте адрес сервера в настройках.',
        0,
        true,
      );
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await doFetch(token);
  if (res.status === 401 && token && !path.startsWith('/auth/refresh')) {
    try {
      const next = await refreshAccessToken();
      tokenRefreshedListener?.(next);
      res = await doFetch(next);
    } catch {
      // Refresh failed; report the 401 below.
    }
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const detail = formatApiDetail(body) || `HTTP ${res.status}`;
    throw new MobileApiError(detail, res.status, false);
  }
  return body as T;
}

export async function register(username: string, email: string, password: string) {
  await request('/auth/register', { method: 'POST', body: JSON.stringify({ username, email, password }) });
  return request<{ access_token: string; refresh_token: string; token_type: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function youtubeEmbed(url: string | null): string | null {
  if (!url) return null;
  const m = url.match(/(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{6,})/);
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1&mute=0&playsinline=1&controls=1&rel=0&modestbranding=1` : null;
}

export function isDuplicateVoteError(err: unknown): boolean {
  return err instanceof MobileApiError && err.status === 409;
}

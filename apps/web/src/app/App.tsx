import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ApiError, apiFetch as request } from '../shared/api/client';
import { getRuntimeWsBaseUrl, resolveApiAssetUrl } from '../shared/api/config';
import { nextStepAfterVote } from '../shared/lib/feed';
import { buildJoinUrl, extractRoomCode } from '../shared/lib/invite';
import { clearTokens, getAccessToken, saveTokens } from '../shared/lib/storage';
import { applyTheme, persistTheme, readStoredTheme, type Theme } from '../shared/lib/theme';
import { getYouTubeEmbedUrl } from '../shared/lib/youtube';
import { getCurrentCity, geocodeCity, isGeoSupported } from '../shared/lib/geo';
import { placesApi } from '../features/places/api';
import { roomsApi } from '../features/rooms/api';
import { describeMovieFeedError } from '../features/movies/api';
import { ModeCircle, MODE_OPTIONS } from '../components/ModeCircle';
import { PlaceCard } from '../components/PlaceCard';
import { PlaceCategoryIcon, SearchModeIcon } from '../components/icons';
import type {
  AuthMode,
  Coords,
  HistoryItem,
  MatchResult,
  Movie,
  Palette,
  Place,
  Room,
  Screen,
  SearchMode,
  Session,
  SessionMatch,
  User,
  UserLocation,
  VoteValue,
} from '../shared/types/domain';

const FALLBACK_PALETTE: Palette = {
  primary: '#efbd42',
  secondary: '#e5679f',
  glow: 'rgba(239,189,66,.28)',
  ink: '#121212',
};

const MODE_META: Record<SearchMode, { label: string; short: string; defaultRoomName: string; desc: string }> = {
  movies: {
    label: 'Фильмы',
    short: 'MOVIES',
    defaultRoomName: 'Вечер кино',
    desc: 'Трейлеры, жанры и умный exploration 25%',
  },
  restaurants: {
    label: 'Кафе и рестораны',
    short: 'FOOD',
    defaultRoomName: 'Где поужинать',
    desc: 'Реальные заведения рядом с вами на карте',
  },
  entertainment: {
    label: 'Развлечения',
    short: 'PLAY',
    defaultRoomName: 'Куда сходить',
    desc: 'Парки, кинотеатры, бары, квесты и досуг',
  },
};

function App() {
  const initialInvite = useMemo(() => extractRoomCode(window.location.pathname, window.location.search), []);
  const [pendingInvite, setPendingInvite] = useState<string | null>(initialInvite);
  const [screen, setScreen] = useState<Screen>(() => (getAccessToken() ? 'home' : initialInvite ? 'auth' : 'landing'));
  const [token, setToken] = useState(() => getAccessToken());
  const [user, setUser] = useState<User | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [authLoading, setAuthLoading] = useState(Boolean(getAccessToken()));
  const [room, setRoom] = useState<Room | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [matchResult, setMatchResult] = useState<MatchResult | null>(null);
  const [error, setError] = useState('');
  const [ageGateOpen, setAgeGateOpen] = useState(false);
  const [ageSaving, setAgeSaving] = useState(false);
  const [location, setLocation] = useState<UserLocation | null>(null);
  const [theme, setTheme] = useState<Theme>(readStoredTheme);
  const [wsConnected, setWsConnected] = useState(false);

  const toggleTheme = () => setTheme((current) => (current === 'light' ? 'dark' : 'light'));

  useEffect(() => {
    applyTheme(theme);
    persistTheme(theme);
  }, [theme]);

  const authenticated = Boolean(token && user);

  useEffect(() => {
    if (!authenticated || !pendingInvite || !token) return;
    const codeToJoin = pendingInvite;
    setPendingInvite(null);
    window.history.replaceState({}, '', '/');
    request<Room>('/rooms/join', { method: 'POST', body: JSON.stringify({ code: codeToJoin }) }, token)
      .then((joined) => {
        setRoom(joined);
        setScreen('room');
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : 'Не удалось войти по приглашению');
      });
  }, [authenticated, pendingInvite, token]);

  useEffect(() => {
    if (!token) {
      setUser(null);
      setAuthLoading(false);
      return;
    }
    let active = true;
    setAuthLoading(true);
    request<User>('/auth/me', {}, token)
      .then((me) => {
        if (!active) return;
        setUser(me);
        setScreen((current) => (current === 'landing' || current === 'auth' ? 'home' : current));
        setAgeGateOpen(!me.birth_date);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          clearTokens();
          setToken('');
          setUser(null);
          setScreen('landing');
        } else {
          clearTokens();
          setToken('');
          setUser(null);
          setScreen('landing');
          setError('Не удалось подключиться к серверу. Проверьте, что API запущен.');
        }
      })
      .finally(() => active && setAuthLoading(false));
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    const roomId = room?.id;
    if (!roomId || !token || !['room', 'session', 'match'].includes(screen)) {
      setWsConnected(false);
      return;
    }
    const wsBase = getRuntimeWsBaseUrl();
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | undefined;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(`${wsBase}/ws/rooms/${roomId}?token=${encodeURIComponent(token)}`);
      ws.onopen = () => {
        if (!closed) setWsConnected(true);
      };
      ws.onmessage = (event) => {
        try {
          if (closed) return;
          const msg = JSON.parse(event.data) as { type: string; payload?: unknown };
          if (
            (msg.type === 'ROOM_READY_CHANGED' || msg.type === 'ROOM_TASK_CHANGED' || msg.type === 'ROOM_MEMBER_JOINED') &&
            msg.payload &&
            typeof msg.payload === 'object'
          ) {
            setRoom(msg.payload as Room);
          }
          if (msg.type === 'ROOM_MEMBER_LEFT') {
            request<Room>(`/rooms/${roomId}`, {}, token)
              .then((fresh) => {
                if (!closed) setRoom(fresh);
              })
              .catch(() => undefined);
          }
          if (msg.type === 'SESSION_STARTED' && msg.payload && typeof msg.payload === 'object') {
            const payload = msg.payload as { session_id: string; room_id?: string; created_at?: string };
            setSession({
              id: payload.session_id,
              room_id: payload.room_id ?? roomId,
              status: 'ACTIVE',
              created_at: payload.created_at ?? new Date().toISOString(),
            });
            setScreen('session');
          }
          if (msg.type === 'MATCH_FOUND' && msg.payload && typeof msg.payload === 'object') {
            const payload = msg.payload as {
              movie_id?: string | null;
              place_id?: string | null;
              category?: string | null;
              session_id: string;
            };
            setScreen('match');
            if (payload.place_id) {
              request<Place>(`/places/${payload.place_id}`, {}, token)
                .then((place) =>
                  setMatchResult({
                    kind: 'place',
                    category: payload.category === 'RESTAURANT' ? 'restaurants' : 'entertainment',
                    place,
                  })
                )
                .catch(() => undefined);
            } else if (payload.movie_id) {
              request<Movie>(`/movies/${payload.movie_id}`, {}, token)
                .then((movie) => setMatchResult({ kind: 'movie', category: 'movies', movie }))
                .catch(() => undefined);
            }
          }
          if (msg.type === 'SESSION_FINISHED') {
            setSession((prev) => (prev ? { ...prev, status: 'FINISHED' } : prev));
          }
        } catch {
          // Ignore malformed realtime messages.
        }
      };
      ws.onclose = () => {
        if (closed) return;
        setWsConnected(false);
        reconnectTimer = window.setTimeout(connect, 3500);
      };
      ws.onerror = () => {
        if (!closed) setWsConnected(false);
      };
    };

    connect();
    return () => {
      closed = true;
      setWsConnected(false);
      window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [room?.id, token, screen]);

  useEffect(() => {
    if (screen !== 'room' || !room?.active_session_id) return;
    setSession({
      id: room.active_session_id,
      room_id: room.id,
      status: 'ACTIVE',
      created_at: room.created_at,
    });
    setScreen('session');
  }, [screen, room?.id, room?.active_session_id, room?.created_at]);

  useEffect(() => {
    if (!room || !token) return;
    setError('');
    return () => setError('');
  }, [room?.id, token]);

  const saveBirthDate = async (birthDate: string) => {
    if (!birthDate) return;
    setAgeSaving(true);
    setError('');
    try {
      const updated = await request<User>(
        '/users/me/age',
        {
          method: 'PATCH',
          body: JSON.stringify({ birth_date: birthDate }),
        },
        token
      );
      setUser(updated);
      setAgeGateOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить возраст');
    } finally {
      setAgeSaving(false);
    }
  };

  const logout = () => {
    clearTokens();
    setToken('');
    setUser(null);
    setRoom(null);
    setSession(null);
    setLocation(null);
    setScreen('landing');
  };

  const handleAuth = async (mode: AuthMode, data: { username?: string; email: string; password: string }) => {
    setError('');
    try {
      if (mode === 'register') {
        await request<User>('/auth/register', {
          method: 'POST',
          body: JSON.stringify({ username: data.username, email: data.email, password: data.password }),
        });
      }
      const result = await request<{ access_token: string; refresh_token: string; token_type: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: data.email, password: data.password }),
      });
      saveTokens(result.access_token, result.refresh_token);
      setToken(result.access_token);
      const me = await request<User>('/auth/me', {}, result.access_token);
      setUser(me);
      setScreen('home');
      setAgeGateOpen(!me.birth_date);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось выполнить вход');
    }
  };

  if (authLoading && !user) {
    return (
      <div className="app-shell boot-screen">
        <div className="boot-card">
          <span className="brand-mark">T</span>
          <strong>Подключаем TasteSync…</strong>
          <span>Проверяем сессию</span>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="grain" />
      {screen === 'landing' && (
        <Landing
          theme={theme}
          onToggleTheme={toggleTheme}
          onAuth={(mode) => {
            setError('');
            setAuthMode(mode);
            setScreen('auth');
          }}
        />
      )}
      {screen === 'auth' && (
        <Auth
          mode={authMode}
          error={error}
          theme={theme}
          onToggleTheme={toggleTheme}
          onModeChange={(mode) => {
            setError('');
            setAuthMode(mode);
          }}
          onBack={() => {
            setError('');
            setScreen('landing');
          }}
          onSubmit={handleAuth}
        />
      )}
      {authenticated && screen === 'home' && (
        <Home
          user={user}
          token={token}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenSettings={() => setScreen('settings')}
          onRoom={(r) => {
            setRoom(r);
            setScreen('room');
          }}
          onError={setError}
          error={error}
        />
      )}
      {authenticated && screen === 'room' && room && (
        <RoomLobby
          user={user}
          token={token}
          room={room}
          wsConnected={wsConnected}
          theme={theme}
          onToggleTheme={toggleTheme}
          onBack={() => {
            setRoom(null);
            setScreen('home');
          }}
          onRoomChange={setRoom}
          onStarted={(s) => {
            setSession(s);
            setScreen('session');
          }}
          onError={setError}
          location={location}
          onLocation={setLocation}
        />
      )}
      {authenticated && screen === 'session' && session && room && (
        <SearchSession
          token={token}
          session={session}
          room={room}
          onMatch={(result) => {
            setMatchResult(result);
            setScreen('match');
          }}
          onFinish={() => {
            setScreen('home');
            setSession(null);
          }}
          location={location}
          onLocation={setLocation}
        />
      )}
      {authenticated && screen === 'match' && room && (
        <MatchScreen
          result={matchResult}
          room={room}
          theme={theme}
          onToggleTheme={toggleTheme}
          onBack={() => {
            setSession(null);
            setMatchResult(null);
            setScreen('home');
          }}
        />
      )}
      {authenticated && screen === 'settings' && (
        <Settings
          user={user}
          theme={theme}
          onToggleTheme={toggleTheme}
          token={token}
          onBack={() => setScreen('home')}
          onLogout={logout}
          onEditAge={() => setAgeGateOpen(true)}
        />
      )}
      {error && (screen === 'home' || screen === 'landing' || screen === 'room') && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button onClick={() => setError('')} aria-label="Закрыть уведомление">
            ×
          </button>
        </div>
      )}
      {authenticated && ageGateOpen && (
        <AgeGate
          user={user}
          saving={ageSaving}
          required={!user?.birth_date}
          onSave={saveBirthDate}
          onClose={() => (!user?.birth_date ? undefined : setAgeGateOpen(false))}
        />
      )}
    </div>
  );
}

function BrandLogo({ onClick }: { onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={`brand ${onClick ? 'brand-btn' : ''}`} onClick={onClick}>
      <span className="brand-mark">T</span>
      <span className="brand-wordmark">
        TASTE<span>SYNC</span>
      </span>
    </Tag>
  );
}

function Shell({
  children,
  eyebrow,
  title,
  subtitle,
  actions,
  onBrandClick,
}: {
  children: React.ReactNode;
  eyebrow?: string;
  title?: React.ReactNode;
  subtitle?: string;
  actions?: React.ReactNode;
  onBrandClick?: () => void;
}) {
  return (
    <main className="page">
      <div className="nav">
        <BrandLogo onClick={onBrandClick} />
        <div className="nav-actions">{actions}</div>
      </div>
      <div className="page-inner">
        <div className="hero-copy">
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          {title && <h1>{title}</h1>}
          {subtitle && <p>{subtitle}</p>}
        </div>
        {children}
      </div>
    </main>
  );
}

function Landing({
  theme,
  onToggleTheme,
  onAuth,
}: {
  theme: Theme;
  onToggleTheme: () => void;
  onAuth: (mode: AuthMode) => void;
}) {
  return (
    <Shell
      eyebrow="SOCIAL TASTE DISCOVERY"
      title={
        <>
          Не спорьте, <span>что выбрать.</span>
          <br />
          Решайте вместе.
        </>
      }
      subtitle="Общие комнаты в реальном времени для фильмов, ресторанов и развлечений — свайпайте карточки и находите идеальный match за пару минут."
      actions={
        <>
          <button className="theme-toggle" onClick={onToggleTheme} aria-label="Переключить тему" title="Переключить тему">
            {theme === 'light' ? '☾' : '☀'}
          </button>
          <button className="nav-link" onClick={() => onAuth('login')}>
            Войти
          </button>
        </>
      }
    >
      <div className="hero-modes">
        {(['movies', 'restaurants', 'entertainment'] as SearchMode[]).map((m) => (
          <div key={m} className={`hero-mode-pill mode-${m}`}>
            <SearchModeIcon mode={m} size={16} />
            <span>{MODE_META[m].label}</span>
          </div>
        ))}
      </div>
      <div className="hero-actions">
        <button className="btn btn-primary" onClick={() => onAuth('register')}>
          Начать бесплатно <span>→</span>
        </button>
        <button className="btn btn-ghost" onClick={() => onAuth('login')}>
          У меня уже есть аккаунт
        </button>
      </div>
      <div className="feature-grid">
        <div className="feature-card accent">
          <small>01 · КОМНАТА</small>
          <h3>Создайте лобби</h3>
          <p>Отправьте друзьям 6-значный код, ссылку или покажите QR-код — они зайдут с веба или Android APK.</p>
        </div>
        <div className="feature-card">
          <small>02 · КАТЕГОРИЯ</small>
          <h3>Фильмы, еда или досуг</h3>
          <p>Крутите колесо выбора: трейлеры фильмов, кафе и рестораны рядом или развлечения в вашем городе.</p>
        </div>
        <div className="feature-card">
          <small>03 · MATCH</small>
          <h3>Общее решение</h3>
          <p>Голосуйте Like, Skip или Dislike. Как только все выберут один вариант — на всех экранах откроется match.</p>
        </div>
      </div>
      <div className="idea-strip">
        <span>Умный exploration 25%</span>
        <strong>
          Лента подстраивается под вкусы компании, но четверть карточек намеренно открывает неожиданные варианты вне привычных жанров.
        </strong>
      </div>
    </Shell>
  );
}

function Auth({
  mode,
  theme,
  onToggleTheme,
  onModeChange,
  onBack,
  onSubmit,
  error,
}: {
  mode: AuthMode;
  theme: Theme;
  onToggleTheme: () => void;
  onModeChange: (m: AuthMode) => void;
  onBack: () => void;
  onSubmit: (m: AuthMode, d: { username?: string; email: string; password: string }) => void;
  error: string;
}) {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    const form = new FormData(e.currentTarget);
    await onSubmit(mode, {
      username: String(form.get('username') ?? username),
      email: String(form.get('email') ?? email).trim(),
      password: String(form.get('password') ?? password),
    });
    setLoading(false);
  };
  return (
    <Shell
      eyebrow="ACCOUNT"
      title={
        mode === 'login' ? (
          <>С возвращением.</>
        ) : (
          <>
            Добро пожаловать
            <br />в <span>TasteSync.</span>
          </>
        )
      }
      subtitle={
        mode === 'login'
          ? 'Войдите, чтобы вернуться к своим комнатам и истории совпадений.'
          : 'Создайте аккаунт за 15 секунд и начните выбирать фильмы и места вместе.'
      }
      actions={
        <>
          <button className="theme-toggle" onClick={onToggleTheme} aria-label="Переключить тему" title="Переключить тему">
            {theme === 'light' ? '☾' : '☀'}
          </button>
          <button className="nav-link" onClick={onBack}>
            ← назад
          </button>
        </>
      }
    >
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
            onClick={() => onModeChange('login')}
          >
            Вход
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={`auth-tab ${mode === 'register' ? 'active' : ''}`}
            onClick={() => onModeChange('register')}
          >
            Регистрация
          </button>
        </div>
        {mode === 'register' && (
          <label>
            Имя пользователя
            <input
              name="username"
              autoComplete="nickname"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              minLength={3}
              placeholder="alex"
              required
            />
          </label>
        )}
        <label>
          Email
          <input
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            required
          />
        </label>
        <label>
          Пароль
          <input
            name="password"
            type="password"
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={mode === 'register' ? 8 : undefined}
            placeholder={mode === 'register' ? 'минимум 8 символов' : '••••••••'}
            required
          />
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn-primary wide" type="submit" disabled={loading}>
          {loading ? 'Подключаем…' : mode === 'login' ? 'Войти' : 'Создать аккаунт'} <span>→</span>
        </button>
      </form>
    </Shell>
  );
}

function Home({
  user,
  token,
  theme,
  onToggleTheme,
  onOpenSettings,
  onRoom,
  onError,
  error,
}: {
  user: User | null;
  token: string;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onRoom: (r: Room) => void;
  onError: (e: string) => void;
  error: string;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [selectedTask, setSelectedTask] = useState<SearchMode>('movies');
  const [name, setName] = useState(MODE_META.movies.defaultRoomName);
  const [nameTouched, setNameTouched] = useState(false);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);

  const selectTask = (next: SearchMode) => {
    setSelectedTask(next);
    if (!nameTouched) setName(MODE_META[next].defaultRoomName);
  };

  const openCreateModal = () => {
    setSelectedTask('movies');
    setName(MODE_META.movies.defaultRoomName);
    setNameTouched(false);
    setCreateOpen(true);
  };

  const create = async () => {
    setLoading(true);
    try {
      const created = await request<Room>(
        '/rooms',
        { method: 'POST', body: JSON.stringify({ name: name.trim() || MODE_META[selectedTask].defaultRoomName, task: selectedTask }) },
        token
      );
      const detail = await request<Room>(`/rooms/${created.id}`, {}, token);
      onRoom(detail);
      setCreateOpen(false);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Ошибка создания комнаты');
    } finally {
      setLoading(false);
    }
  };

  const join = async (targetCode = code) => {
    setLoading(true);
    try {
      const joined = await request<Room>(
        '/rooms/join',
        { method: 'POST', body: JSON.stringify({ code: targetCode.trim().toUpperCase() }) },
        token
      );
      onRoom(joined);
      setJoinOpen(false);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Комната не найдена');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    request<{ items: HistoryItem[] }>('/me/history?limit=6', {}, token)
      .then((data) => {
        if (active) setHistory(data.items);
      })
      .catch(() => undefined)
      .finally(() => active && setHistoryLoading(false));
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <Shell
      eyebrow="YOUR DASHBOARD"
      title={
        <>
          Выбираем <span>вместе.</span>
        </>
      }
      subtitle={`${user?.username ?? 'Пользователь'}, создайте комнату для фильмов, ресторанов или развлечений — или войдите по коду друзей.`}
      actions={
        <>
          <button className="theme-toggle" onClick={onToggleTheme} aria-label="Переключить тему" title="Тема">
            {theme === 'light' ? '☾' : '☀'}
          </button>
          <button className="avatar-button" onClick={onOpenSettings} title="Настройки профиля">
            {(user?.username ?? 'U').slice(0, 1).toUpperCase()}
          </button>
        </>
      }
    >
      <div className="dashboard-grid">
        <button className="big-action dark" onClick={openCreateModal}>
          <span className="action-number">01</span>
          <span className="action-icon">＋</span>
          <strong>Создать комнату</strong>
          <small>Фильмы, рестораны или развлечения</small>
          <em>→</em>
        </button>
        <button className="big-action yellow" onClick={() => setJoinOpen(true)}>
          <span className="action-number">02</span>
          <span className="action-icon">⌂</span>
          <strong>Войти по коду</strong>
          <small>У друзей уже открыта комната?</small>
          <em>→</em>
        </button>
      </div>
      <div className="dashboard-note">
        <div>
          <span className="eyebrow">КАК ЭТО РАБОТАЕТ</span>
          <h3>Никакого doom-scrolling.</h3>
        </div>
        <p>
          В лобби можно переключить режим на кино, кафе или досуг. Каждый новый batch смешивает любимые жанры и 25% exploration, а совпадение приходит мгновенно на все устройства.
        </p>
      </div>
      {error && <div className="form-error dashboard-error">{error}</div>}
      <div className="history-section">
        <div className="history-head">
          <div>
            <span className="eyebrow">ИСТОРИЯ КОМНАТ</span>
            <h2>Ваши недавние сессии.</h2>
          </div>
          {history.length > 0 && <span className="eyebrow">{history.length} комнат</span>}
        </div>
        {historyLoading ? (
          <div className="loading-card history-loading">Загружаем историю…</div>
        ) : history.length === 0 ? (
          <div className="empty-card history-empty">
            <span className="eyebrow">ПОКА ПУСТО</span>
            <strong>Завершите первую сессию — найденные фильмы и места появятся здесь.</strong>
          </div>
        ) : (
          <div className="history-grid">
            {history.map((item) => {
              const matchedPlaces = item.matched_places ?? [];
              const totalMatches = item.matched_movies.length + matchedPlaces.length;
              const taskMode: SearchMode = item.room_task ?? 'movies';
              return (
                <button
                  type="button"
                  className="history-card"
                  key={item.room_id}
                  onClick={() => void join(item.room_code)}
                  title="Открыть комнату"
                >
                  <div className="history-card-top">
                    <strong>{item.room_name}</strong>
                    <span className="code-pill small">{item.room_code}</span>
                  </div>
                  <div className="history-card-meta">
                    <span>{MODE_META[taskMode].short}</span>
                    <span>{new Date(item.created_at).toLocaleDateString('ru-RU')}</span>
                    <span>{item.member_count} чел.</span>
                    <span>{totalMatches > 0 ? `${totalMatches} match` : item.room_status.toLowerCase()}</span>
                  </div>
                  {item.matched_movies.length > 0 && (
                    <div className="history-posters">
                      {item.matched_movies.slice(0, 3).map((movie) => (
                        <div
                          className="history-poster"
                          key={movie.id}
                          title={movie.title}
                          style={{ backgroundImage: movie.poster_url ? `url(${movie.poster_url})` : 'none' }}
                        >
                          <span>{!movie.poster_url ? movie.title : ''}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {item.matched_movies.length === 0 && matchedPlaces.length > 0 && (
                    <div className="history-places">
                      {matchedPlaces.slice(0, 2).map((pl) => (
                        <div className="history-place-chip" key={pl.id}>
                          <PlaceCategoryIcon category={pl.category} size={14} />
                          <span>{pl.name}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {createOpen && (
        <Modal title="Новая комната" onClose={() => setCreateOpen(false)}>
          <div className="create-modes">
            {(['movies', 'restaurants', 'entertainment'] as SearchMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`create-mode-btn ${selectedTask === m ? 'active' : ''}`}
                onClick={() => selectTask(m)}
              >
                <SearchModeIcon mode={m} size={18} />
                <div>
                  <strong>{MODE_META[m].label}</strong>
                  <small>{MODE_META[m].desc}</small>
                </div>
              </button>
            ))}
          </div>
          <label>
            Название комнаты
            <input
              autoFocus
              value={name}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && name.trim() && !loading) void create();
              }}
            />
          </label>
          <button disabled={loading || !name.trim()} className="btn btn-primary wide" onClick={create}>
            {loading ? 'Создаём…' : 'Создать комнату →'}
          </button>
        </Modal>
      )}
      {joinOpen && (
        <Modal title="Войти по коду" onClose={() => setJoinOpen(false)}>
          <label>
            Код комнаты
            <input
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && code.trim().length >= 4 && !loading) void join();
              }}
              maxLength={8}
              placeholder="K7P2QA"
            />
          </label>
          <button disabled={loading || code.trim().length < 4} className="btn btn-primary wide" onClick={() => void join()}>
            {loading ? 'Входим…' : 'Войти →'}
          </button>
        </Modal>
      )}
    </Shell>
  );
}

function RoomLobby({
  user,
  token,
  room,
  wsConnected,
  theme,
  onToggleTheme,
  onBack,
  onRoomChange,
  onStarted,
  onError,
  location,
  onLocation,
}: {
  user: User | null;
  token: string;
  room: Room;
  wsConnected: boolean;
  theme: Theme;
  onToggleTheme: () => void;
  onBack: () => void;
  onRoomChange: (r: Room) => void;
  onStarted: (s: Session) => void;
  onError: (e: string) => void;
  location: UserLocation | null;
  onLocation: (l: UserLocation | null) => void;
}) {
  const me = room.members.find((m) => m.user_id === user?.id);
  const allReady = room.members.length > 0 && room.members.every((m) => m.is_ready);
  const isOwner = room.owner_id === user?.id;
  const task = room.task ?? 'movies';
  const [starting, setStarting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [pendingTask, setPendingTask] = useState<SearchMode>(task);
  const taskTimerRef = useRef<number | undefined>(undefined);
  const taskSeqRef = useRef(0);
  useEffect(() => () => window.clearTimeout(taskTimerRef.current), []);
  useEffect(() => {
    setPendingTask(room.task ?? 'movies');
  }, [room.task]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const fresh = await request<Room>(`/rooms/${room.id}`, {}, token);
        if (active) onRoomChange(fresh);
      } catch {
        // Transient errors are ignored; the next tick retries.
      }
    };
    const timer = window.setInterval(refresh, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [room.id, token, onRoomChange]);

  const setTask = (next: SearchMode) => {
    const seq = ++taskSeqRef.current;
    setPendingTask(next);
    window.clearTimeout(taskTimerRef.current);
    taskTimerRef.current = window.setTimeout(async () => {
      try {
        const updated = await roomsApi.updateTask(room.id, next, token);
        if (taskSeqRef.current !== seq) return;
        onRoomChange(updated);
      } catch (e) {
        if (taskSeqRef.current === seq) {
          onError(e instanceof Error ? e.message : 'Не удалось изменить категорию');
          setPendingTask(room.task ?? 'movies');
        }
      }
    }, 300);
  };

  const setReady = async () => {
    try {
      const result = await request<{ room: Room; is_ready: boolean }>(`/rooms/${room.id}/ready?ready=${!me?.is_ready}`, { method: 'PATCH' }, token);
      onRoomChange(result.room);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Не удалось обновить статус');
    }
  };

  const start = async () => {
    setStarting(true);
    try {
      const result = await request<{ session_id: string; room_id: string; status: string; created_at: string }>(
        '/rooms/' + room.id + '/start',
        { method: 'POST' },
        token
      );
      onStarted({ id: result.session_id, room_id: result.room_id, status: 'ACTIVE', created_at: result.created_at });
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Не удалось начать сессию');
    } finally {
      setStarting(false);
    }
  };

  const leaveRoom = async () => {
    setLeaving(true);
    try {
      await request(`/rooms/${room.id}/members/me`, { method: 'DELETE' }, token);
      onBack();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Не удалось покинуть комнату');
    } finally {
      setLeaving(false);
    }
  };

  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const inviteUrl = useMemo(() => buildJoinUrl(room.code, window.location.origin), [room.code]);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(inviteUrl, { margin: 1, width: 220 })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [inviteUrl]);

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 2000);
    } catch {
      setCopied('fail');
    }
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 4000);
    return () => clearTimeout(timer);
  }, [copied]);

  const heading = MODE_OPTIONS.find((option) => option.mode === pendingTask);
  const needsLocation = pendingTask !== 'movies';
  const canReady = !needsLocation || Boolean(location);

  return (
    <Shell
      eyebrow="ROOM LOBBY"
      title={
        <>
          {room.name}
          <br />
          <span>{room.code}</span>
        </>
      }
      subtitle="Выберите категорию для игры и дождитесь, пока все участники нажмут «Готов»."
      onBrandClick={onBack}
      actions={
        <>
          <span className={`live-pill ${wsConnected ? 'online' : ''}`}>
            <i />
            {wsConnected ? 'LIVE' : 'SYNC…'}
          </span>
          <button className="theme-toggle" onClick={onToggleTheme} aria-label="Переключить тему" title="Тема">
            {theme === 'light' ? '☾' : '☀'}
          </button>
          <button className="nav-link" onClick={onBack}>
            ← на главную
          </button>
        </>
      }
    >
      <div className="room-head">
        <div>
          <span className="eyebrow">КОД КОМНАТЫ</span>
          <div>
            <button className="code-pill" onClick={() => void copyCode()}>
              {room.code} ⧉
            </button>
            {copied === 'ok' && (
              <span className="code-copied" role="status">
                Скопировано
              </span>
            )}
            {copied === 'fail' && (
              <span className="code-copied warn" role="status">
                Скопируйте вручную: {room.code}
              </span>
            )}
          </div>
        </div>
        <div className={`status-dot ${allReady ? 'ready' : ''}`}>
          {allReady ? 'Все готовы ✓' : `${room.members.filter((m) => m.is_ready).length}/${room.members.length} готовы`}
        </div>
      </div>

      <div className="lobby-category">
        <div className="category-picker">
          <span className="eyebrow">{isOwner ? 'Крутите колесо — выберите категорию' : 'Категория игры'}</span>
          {isOwner ? (
            <ModeCircle inline mode={pendingTask} onModeChange={setTask} />
          ) : (
            <div className="category-picker-readout">
              <SearchModeIcon mode={pendingTask} size={20} />
              <span>{MODE_META[pendingTask].label}</span>
            </div>
          )}
          <div className="category-picker-foot">
            Будем искать: <strong>{MODE_META[pendingTask].label}</strong> ({heading?.label ?? 'MOVIES'})
            {!isOwner && ' · выбирает владелец'}
          </div>
        </div>
      </div>

      {needsLocation && (
        <div className="lobby-location">
          <span className="eyebrow">ВАША ЛОКАЦИЯ</span>
          <LocationPanel location={location} onLocation={onLocation} />
          {!location && (
            <p className="hint">
              Заведения ищем рядом с вами — разрешите геолокацию или укажите город вручную. Кнопка «Готов» откроется сразу после этого.
            </p>
          )}
        </div>
      )}

      <div className="lobby-grid" style={{ marginTop: 20 }}>
        <div>
          <div className="members-list" style={{ marginTop: 0 }}>
            {room.members.map((m) => (
              <div className="member-row" key={m.user_id}>
                <div className="member-avatar">{m.username.slice(0, 1).toUpperCase()}</div>
                <div>
                  <strong>
                    {m.username}
                    {m.user_id === user?.id ? ' (вы)' : ''}
                  </strong>
                  <small>{m.role === 'OWNER' ? 'владелец' : m.is_ready ? 'готов' : 'ожидает'}</small>
                </div>
                <span className={`ready-badge ${m.is_ready ? 'on' : ''}`}>{m.is_ready ? 'READY' : '—'}</span>
              </div>
            ))}
          </div>
          <div className="room-footer">
            <button className={`btn ${me?.is_ready ? 'btn-dark' : 'btn-primary'}`} onClick={setReady} disabled={!canReady}>
              {!canReady ? 'Сначала — локация' : me?.is_ready ? 'Я готов ✓' : 'Я готов'}
            </button>
            <button disabled={!isOwner || !allReady || starting} className="btn btn-dark" onClick={start}>
              {starting ? 'Запуск…' : isOwner ? 'Начать сессию →' : 'Ждём владельца'}
            </button>
          </div>
          {!isOwner && (
            <div className="member-leave-row">
              <p className="hint">Владелец комнаты выбирает категорию и запускает сессию после готовности всех участников.</p>
              <button className="nav-link danger-link" disabled={leaving} onClick={() => void leaveRoom()}>
                {leaving ? 'Выходим…' : 'Покинуть комнату'}
              </button>
            </div>
          )}
        </div>
        <div className="qr-panel">
          <span className="eyebrow">ПРИГЛАШЕНИЕ ПО QR</span>
          {qrDataUrl ? <img className="qr-image" src={qrDataUrl} alt="QR-код для входа в комнату" /> : <div className="qr-placeholder">…</div>}
          <button className="btn btn-ghost wide" onClick={() => void copyInvite()}>
            {inviteCopied ? 'Ссылка скопирована ✓' : 'Скопировать ссылку'}
          </button>
          <p className="hint">Отсканируйте из мобильного приложения TasteSync или отправьте ссылку друзьям.</p>
        </div>
      </div>
    </Shell>
  );
}

function LocationPanel({ location, onLocation }: { location: UserLocation | null; onLocation: (l: UserLocation | null) => void }) {
  const [opening, setOpening] = useState(false);
  const [manual, setManual] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [err, setErr] = useState('');
  const supported = isGeoSupported();

  if (location) {
    const label = location.city ?? `${location.coords.latitude.toFixed(3)}, ${location.coords.longitude.toFixed(3)}`;
    return (
      <div className="location-chip ok">
        <span className="geo-dot" />
        {label}
        <button className="nav-link" onClick={() => onLocation(null)}>
          изменить
        </button>
      </div>
    );
  }

  const open = async () => {
    setOpening(true);
    setErr('');
    try {
      const located = await getCurrentCity();
      onLocation(located);
    } catch {
      setErr('Не получилось определить местоположение автоматически.');
      setManual(true);
    } finally {
      setOpening(false);
    }
  };

  const find = async () => {
    if (!query.trim()) return;
    setSearching(true);
    setErr('');
    try {
      const found = await geocodeCity(query.trim());
      if (!found) setErr('Город не найден');
      else onLocation(found);
    } catch {
      setErr('Не удалось найти город');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="location-panel">
      {supported && !manual ? (
        <button className="btn btn-primary wide" onClick={open} disabled={opening}>
          {opening ? 'Определяем…' : 'Разрешить геолокацию'}
        </button>
      ) : (
        <div className="location-manual">
          <input
            className="location-city-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void find();
            }}
            placeholder="Город, например Москва"
          />
          <button className="btn btn-dark" onClick={find} disabled={searching || !query.trim()}>
            {searching ? 'Ищем…' : 'Найти'}
          </button>
        </div>
      )}
      {err && <div className="form-error">{err}</div>}
      {supported && !manual && (
        <button type="button" className="switch-link" onClick={() => setManual(true)}>
          Геолокация не работает? Укажите город вручную
        </button>
      )}
    </div>
  );
}

function SearchSession({
  token,
  session,
  room,
  onMatch,
  onFinish,
  location,
  onLocation,
}: {
  token: string;
  session: Session;
  room: Room;
  onMatch: (result: MatchResult) => void;
  onFinish: () => void;
  location: UserLocation | null;
  onLocation: (l: UserLocation | null) => void;
}) {
  const mode = room.task ?? 'movies';
  const [movies, setMovies] = useState<Movie[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [palette, setPalette] = useState<Palette>(FALLBACK_PALETTE);
  const [city, setCity] = useState<string | null>(null);
  const [geoDenied, setGeoDenied] = useState(false);
  const coordsRef = useRef<Coords | null>(null);
  const feedSeqRef = useRef(0);
  const onMatchRef = useRef(onMatch);
  const onFinishRef = useRef(onFinish);
  useEffect(() => {
    onMatchRef.current = onMatch;
  }, [onMatch]);
  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);

  useEffect(() => {
    if (location) {
      coordsRef.current = location.coords;
      setCity(location.city);
    }
  }, [location]);

  const movie = movies[index];
  const place = places[index];
  const item = mode === 'movies' ? movie : place;
  const totalItems = mode === 'movies' ? movies.length : places.length;

  const loadFeed = useMemo(
    () => async (targetMode: SearchMode) => {
      const seq = ++feedSeqRef.current;
      setLoading(true);
      setMsg('');
      setIndex(0);
      try {
        if (targetMode === 'movies') {
          const items = await request<Movie[]>(`/sessions/${session.id}/movies?limit=8&exploration_ratio=0.25`, {}, token);
          if (seq !== feedSeqRef.current) return;
          setMovies(items);
          setPlaces([]);
          return;
        }
        let current = coordsRef.current;
        if (!current) {
          try {
            const located = await getCurrentCity();
            current = located.coords;
            coordsRef.current = located.coords;
            if (seq === feedSeqRef.current) setCity(located.city);
          } catch {
            if (seq !== feedSeqRef.current) return;
            setGeoDenied(true);
            setLoading(false);
            setMsg('Разрешите доступ к геолокации или выберите город — заведения ищем рядом с вами.');
            return;
          }
        }
        const items = await placesApi.forSession(session.id, token, targetMode, current);
        if (seq !== feedSeqRef.current) return;
        setPlaces(items);
        setMovies([]);
      } catch (e) {
        if (seq !== feedSeqRef.current) return;
        setMsg(targetMode === 'movies' ? describeMovieFeedError(e) : e instanceof Error ? e.message : 'Не удалось загрузить подборку');
      } finally {
        if (seq === feedSeqRef.current) setLoading(false);
      }
    },
    [session.id, token]
  );

  useEffect(() => {
    setGeoDenied(false);
    void loadFeed(mode);
  }, [mode, session.id, token, loadFeed]);

  useEffect(() => {
    if (!movie?.poster_url) {
      setPalette(FALLBACK_PALETTE);
      return;
    }
    extractPalette(movie.poster_url).then(setPalette).catch(() => setPalette(FALLBACK_PALETTE));
  }, [movie?.poster_url]);

  useEffect(() => {
    if (!session.id || !token) return;
    let active = true;
    let settled = false;
    const poll = async () => {
      if (settled) return;
      try {
        const current = await request<Session>(`/sessions/${session.id}`, {}, token);
        if (!active) return;
        if (current.status === 'FINISHED') {
          settled = true;
          onFinishRef.current();
          return;
        }
        if (current.status !== 'MATCHED') return;
        const resolved = await request<SessionMatch | null>(`/sessions/${session.id}/match`, {}, token);
        if (!active || !resolved) return;
        if (resolved.kind === 'movie' && resolved.movie) {
          settled = true;
          onMatchRef.current({ kind: 'movie', category: 'movies', movie: resolved.movie });
        } else if (resolved.kind === 'place' && resolved.place) {
          settled = true;
          onMatchRef.current({
            kind: 'place',
            category: resolved.category === 'RESTAURANT' ? 'restaurants' : 'entertainment',
            place: resolved.place,
          });
        }
      } catch {
        // Transient errors are ignored; the next tick retries.
      }
    };
    const timer = window.setInterval(poll, 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [session.id, token]);

  const vote = async (value: VoteValue) => {
    if (!item || busy || loading) return;
    setBusy(true);
    setMsg('');
    try {
      if (mode === 'movies' && movie) {
        const result = await request<{ matched: boolean }>(
          `/sessions/${session.id}/votes`,
          { method: 'POST', body: JSON.stringify({ movie_id: movie.id, value }) },
          token
        );
        if (result.matched) {
          onMatch({ kind: 'movie', category: 'movies', movie });
          return;
        }
      } else if (place) {
        const result = await request<{ matched: boolean }>(
          `/sessions/${session.id}/votes`,
          {
            method: 'POST',
            body: JSON.stringify({
              place_id: place.id,
              category: mode === 'restaurants' ? 'RESTAURANT' : 'ENTERTAINMENT',
              value,
            }),
          },
          token
        );
        if (result.matched) {
          onMatch({ kind: 'place', category: mode === 'restaurants' ? 'restaurants' : 'entertainment', place });
          return;
        }
      }
      if (index + 1 >= totalItems) await loadFeed(mode);
      else setIndex((i) => i + 1);
    } catch (e) {
      const step = nextStepAfterVote(e, index, totalItems);
      if (step === 'reload') await loadFeed(mode);
      else if (step === 'advance') setIndex((i) => i + 1);
      else setMsg(e instanceof Error ? e.message : 'Не удалось сохранить выбор');
    } finally {
      setBusy(false);
    }
  };

  const voteRef = useRef(vote);
  useEffect(() => {
    voteRef.current = vote;
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key === '1' || event.key === 'ArrowLeft') void voteRef.current('DISLIKE');
      else if (event.key === '2' || event.key === 'ArrowUp') void voteRef.current('SKIP');
      else if (event.key === '3' || event.key === 'ArrowRight') void voteRef.current('LIKE');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pageStyle =
    mode === 'movies'
      ? {
          '--poster-primary': palette.primary,
          '--poster-secondary': palette.secondary,
          '--poster-glow': palette.glow,
          '--poster-ink': palette.ink,
        }
      : {
          '--poster-primary': mode === 'restaurants' ? '#efbd42' : '#f06aa7',
          '--poster-secondary': mode === 'restaurants' ? '#f06aa7' : '#efbd42',
          '--poster-glow': mode === 'restaurants' ? 'rgba(239,189,66,.3)' : 'rgba(240,106,167,.3)',
          '--poster-ink': '#121212',
        };
  const pageStyleVar = pageStyle as React.CSSProperties;
  const swatchPrimary = mode === 'movies' ? palette.primary : pageStyle['--poster-primary'];
  const swatchSecondary = mode === 'movies' ? palette.secondary : pageStyle['--poster-secondary'];

  const heading = MODE_OPTIONS.find((option) => option.mode === mode);
  const area = mode === 'movies' ? 'EXPLORE · 25%' : 'NEAR · OPENSTREETMAP';
  const title =
    mode === 'movies' ? (
      <>
        Найдём <span>ваш фильм.</span>
      </>
    ) : mode === 'restaurants' ? (
      <>
        Выберем, <span>где поесть.</span>
      </>
    ) : (
      <>
        Куда <span>сходить.</span>
      </>
    );

  return (
    <div className="movie-session-page search-session-page" style={pageStyleVar}>
      <div
        className="cinematic-backdrop"
        style={{ backgroundImage: movie?.backdrop_url || movie?.poster_url ? `url(${movie.backdrop_url || movie.poster_url})` : undefined }}
      />
      <div className="cinematic-tint" />
      <main className="page movie-page">
        <div className="nav">
          <BrandLogo onClick={onFinish} />
          <div className="nav-actions">
            <button className="nav-link" onClick={onFinish}>
              завершить
            </button>
          </div>
        </div>
        <div className="page-inner movie-page-inner">
          <div className="session-top">
            <div>
              <span className="eyebrow">
                ROOM · {room.code}
                {mode === 'movies' ? '' : ` · ${city ?? 'РЯДОМ С ВАМИ'}`}
              </span>
              <h1>{title}</h1>
            </div>
            <div className="poster-swatch" aria-hidden="true">
              <span style={{ background: swatchPrimary }} />
              <span style={{ background: swatchSecondary }} />
            </div>
          </div>
          {loading ? (
            <div className="loading-card movie-loading">{mode === 'movies' ? 'Подбираем фильмы…' : 'Ищем заведения рядом…'}</div>
          ) : item ? (
            mode === 'movies' && movie ? (
              <MovieCard key={movie.id} movie={movie} busy={busy} onVote={vote} />
            ) : place ? (
              <PlaceCard key={place.id} place={place} busy={busy} onVote={vote} />
            ) : null
          ) : (
            <div className="empty-card">
              <strong>{msg || 'Подборка закончилась.'}</strong>
              {geoDenied ? (
                <div className="empty-actions">
                  <LocationPanel
                    location={location}
                    onLocation={(l) => {
                      onLocation(l);
                      if (l) {
                        coordsRef.current = l.coords;
                        setCity(l.city);
                        setGeoDenied(false);
                        void loadFeed(mode);
                      }
                    }}
                  />
                </div>
              ) : (
                <button className="btn btn-dark" onClick={() => void loadFeed(mode)}>
                  Обновить подборку
                </button>
              )}
            </div>
          )}
          <div className="progress-line movie-progress">
            <span style={{ width: `${Math.min(100, ((index + 1) / Math.max(totalItems, 1)) * 100)}%` }} />
          </div>
          <div className="session-footnote">
            <span>
              {Math.min(index + 1, totalItems || 0)} / {totalItems || '—'} · клавиши 1 / 2 / 3 или стрелки
            </span>
            <span>
              {heading?.label} · {area}
            </span>
          </div>
          {msg && !geoDenied && item && <div className="form-error">{msg}</div>}
        </div>
      </main>
    </div>
  );
}

function MovieCard({ movie, busy, onVote }: { movie: Movie; busy: boolean; onVote: (value: VoteValue) => void }) {
  const embedUrl = getYouTubeEmbedUrl(movie.trailer_url);
  const [showPoster, setShowPoster] = useState(false);
  const hasStill = Boolean(movie.backdrop_url || movie.poster_url);

  return (
    <div className="movie-stage-enhanced">
      <section className="movie-visual-card">
        <div className="trailer-frame-wrap">
          {embedUrl && !showPoster ? (
            <iframe
              className="trailer-frame"
              src={embedUrl}
              title={`${movie.title} trailer`}
              allow="autoplay; encrypted-media; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : movie.backdrop_url ? (
            <img className="trailer-fallback" src={movie.backdrop_url} alt={movie.title} />
          ) : movie.poster_url ? (
            <img className="trailer-fallback" src={movie.poster_url} alt={movie.title} />
          ) : (
            <div className="poster-fallback">{movie.title}</div>
          )}
          <div className="trailer-status">{embedUrl && !showPoster ? 'TRAILER · AUTOPLAY · MUTED' : 'STILL · POSTER'}</div>
          {embedUrl && hasStill && (
            <button type="button" className="media-switch-btn" onClick={() => setShowPoster((v) => !v)}>
              {showPoster ? '▶ Трейлер' : 'Постер'}
            </button>
          )}
        </div>
        <div className="movie-votes">
          <button className="vote no" disabled={busy} onClick={() => onVote('DISLIKE')} aria-label="Не нравится (1)">
            <span className="vote-symbol">✕</span>
            <span className="vote-caption">
              Нет <kbd>1</kbd>
            </span>
          </button>
          <button className="vote skip" disabled={busy} onClick={() => onVote('SKIP')} aria-label="Пропустить (2)">
            <span className="vote-symbol">↗</span>
            <span className="vote-caption">
              Пропуск <kbd>2</kbd>
            </span>
          </button>
          <button className="vote yes" disabled={busy} onClick={() => onVote('LIKE')} aria-label="Нравится (3)">
            <span className="vote-symbol">♥</span>
            <span className="vote-caption">
              Нравится <kbd>3</kbd>
            </span>
          </button>
        </div>
      </section>
      <aside className="movie-info-enhanced">
        <div className="info-title-block">
          <span className="info-label">NOW PLAYING</span>
          <h2>{movie.title}</h2>
          <div className="tag-row">
            {movie.genres.slice(0, 4).map((g) => (
              <span className="tag dark" key={g.id}>
                {g.name}
              </span>
            ))}
          </div>
          <span className="info-meta">
            {movie.release_date?.slice(0, 4) ?? '—'} · ★ {movie.vote_average ? movie.vote_average.toFixed(1) : '—'} / 10
          </span>
        </div>
        <div className="info-label">О ФИЛЬМЕ</div>
        <p>{movie.overview || 'Описание пока недоступно.'}</p>
        <div className="info-stat-grid">
          <div>
            <span>POPULARITY</span>
            <strong>{movie.popularity ? movie.popularity.toFixed(0) : '—'}</strong>
          </div>
          <div>
            <span>VOTES</span>
            <strong>{movie.vote_count?.toLocaleString() ?? '—'}</strong>
          </div>
        </div>
        {movie.trailer_url && (
          <a className="trailer-link" href={movie.trailer_url} target="_blank" rel="noreferrer">
            Открыть трейлер на YouTube ↗
          </a>
        )}
        <div className="explore-note">
          <span>WHY THIS FILM</span>
          <strong>Часть выдачи специально выходит за пределы ваших любимых жанров.</strong>
        </div>
      </aside>
    </div>
  );
}

function MatchScreen({
  result,
  room,
  theme,
  onToggleTheme,
  onBack,
}: {
  result: MatchResult | null;
  room: Room;
  theme: Theme;
  onToggleTheme: () => void;
  onBack: () => void;
}) {
  const movie = result?.kind === 'movie' ? result.movie : null;
  const place = result?.kind === 'place' ? result.place : null;
  const [palette, setPalette] = useState<Palette>(FALLBACK_PALETTE);
  const [shared, setShared] = useState(false);

  const primaryPlacePhoto = place ? resolveApiAssetUrl(place.image_url) : null;
  const fallbackPlaceCover = place ? resolveApiAssetUrl(place.cover_url) : null;
  const [placeImgStage, setPlaceImgStage] = useState<'primary' | 'cover' | 'standin'>(() =>
    primaryPlacePhoto ? 'primary' : fallbackPlaceCover ? 'cover' : 'standin'
  );
  const [moviePosterFailed, setMoviePosterFailed] = useState(false);

  useEffect(() => {
    setPlaceImgStage(primaryPlacePhoto ? 'primary' : fallbackPlaceCover ? 'cover' : 'standin');
  }, [place?.id, primaryPlacePhoto, fallbackPlaceCover]);

  useEffect(() => {
    setMoviePosterFailed(false);
    if (movie?.poster_url) {
      extractPalette(movie.poster_url).then(setPalette).catch(() => setPalette(FALLBACK_PALETTE));
    } else {
      setPalette(FALLBACK_PALETTE);
    }
  }, [movie?.id, movie?.poster_url]);

  const primary = movie ? palette.primary : place?.category === 'RESTAURANT' ? '#efbd42' : '#f06aa7';
  const secondary = movie ? palette.secondary : place?.category === 'RESTAURANT' ? '#f06aa7' : '#efbd42';
  const glow = movie ? palette.glow : place?.category === 'RESTAURANT' ? 'rgba(239,189,66,.34)' : 'rgba(240,106,167,.34)';
  const style = { '--poster-primary': primary, '--poster-secondary': secondary, '--poster-glow': glow } as React.CSSProperties;

  const googleMapUrl = place
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.latitude},${place.longitude}`)}`
    : null;
  const yandexMapUrl = place
    ? `https://yandex.ru/maps/?pt=${encodeURIComponent(`${place.longitude},${place.latitude}`)}&z=16&l=map`
    : null;
  const tags = place
    ? place.tags.length > 0
      ? place.tags
      : (place.cuisine ?? '')
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 4)
    : [];
  const activePlacePhoto =
    placeImgStage === 'primary' ? primaryPlacePhoto : placeImgStage === 'cover' ? fallbackPlaceCover : null;
  const bgBackdrop = movie?.backdrop_url || movie?.poster_url || activePlacePhoto || undefined;

  const handlePlaceImageError = () => {
    if (placeImgStage === 'primary' && fallbackPlaceCover && fallbackPlaceCover !== primaryPlacePhoto) {
      setPlaceImgStage('cover');
    } else {
      setPlaceImgStage('standin');
    }
  };

  const shareMatch = async () => {
    const title = place ? place.name : movie?.title ?? 'TasteSync';
    const text = place
      ? `Мы выбрали место в TasteSync: ${place.name}${place.address ? ` (${place.address})` : ''}`
      : `Мы выбрали фильм в TasteSync: ${movie?.title ?? 'Ваш фильм'}`;
    const url = place ? googleMapUrl ?? window.location.origin : movie?.trailer_url ?? window.location.origin;
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url });
        return;
      }
    } catch {
      // Fall back to clipboard below.
    }
    try {
      await navigator.clipboard.writeText(`${text} — ${url}`);
      setShared(true);
      window.setTimeout(() => setShared(false), 2200);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="match-page match-stage-v2" style={style}>
      {bgBackdrop && <div className="match-cinematic-bg" style={{ backgroundImage: `url(${bgBackdrop})` }} />}
      <div className="match-orb match-orb-1" aria-hidden="true" />
      <div className="match-orb match-orb-2" aria-hidden="true" />

      <main className="page match-inner-page">
        <div className="nav">
          <BrandLogo onClick={onBack} />
          <div className="nav-actions">
            <span className="match-room-pill">ROOM · {room.code}</span>
            <button className="theme-toggle" onClick={onToggleTheme} aria-label="Переключить тему" title="Тема">
              {theme === 'light' ? '☾' : '☀'}
            </button>
            <button className="nav-link" onClick={onBack}>
              на главную
            </button>
          </div>
        </div>

        <div className="page-inner match-page-body">
          <header className="match-celebration-head">
            <div className="match-winner-ribbon">
              <span className="match-pulse-dot" />
              <span>★ 100% MATCH · ВСЕ УЧАСТНИКИ ЗА</span>
            </div>
            <h1>
              {result?.kind === 'place' ? (
                <>
                  Решено! <span>Идём сюда.</span>
                </>
              ) : (
                <>
                  Решено! <span>Смотрим это.</span>
                </>
              )}
            </h1>
            <p>
              {result?.kind === 'place'
                ? `Вся компания в комнате «${room.name}» выбрала одно место. Осталось только построить маршрут.`
                : `Вся компания в комнате «${room.name}» выбрала один фильм. Приятного просмотра!`}
            </p>
          </header>

          <section className="match-winner-card">
            <div className="match-media-col">
              {result?.kind === 'place' && place ? (
                <div className="match-media-frame">
                  {activePlacePhoto ? (
                    <img
                      className="match-media-img"
                      src={activePlacePhoto}
                      alt={place.name}
                      onError={handlePlaceImageError}
                    />
                  ) : (
                    <div className="match-media-standin">
                      <div className="icon-scaffold">
                        <PlaceCategoryIcon category={place.category} size={74} />
                      </div>
                      <span>{place.name}</span>
                    </div>
                  )}
                  <div className="match-media-scrim" />
                  <div className="match-media-badges-top">
                    <span className="match-float-pill accent">
                      {place.category === 'RESTAURANT' ? '🍽 РЕСТОРАН / КАФЕ' : '🎭 РАЗВЛЕЧЕНИЯ'}
                    </span>
                    {place.rating ? <span className="match-float-pill">★ {place.rating.toFixed(1)}</span> : null}
                  </div>
                  <div className="match-media-caption">
                    <span>{place.city ?? 'Рядом с вами'}</span>
                    <strong>{place.name}</strong>
                  </div>
                </div>
              ) : movie?.poster_url && !moviePosterFailed ? (
                <div className="match-media-frame">
                  <img
                    className="match-media-img"
                    src={movie.poster_url}
                    alt={movie.title}
                    onError={() => setMoviePosterFailed(true)}
                  />
                  <div className="match-media-scrim" />
                  <div className="match-media-badges-top">
                    <span className="match-float-pill accent">🎬 ВЫБОР ВЕЧЕРА</span>
                    {movie.vote_average ? <span className="match-float-pill">★ {movie.vote_average.toFixed(1)}</span> : null}
                  </div>
                  <div className="match-media-caption">
                    <span>{movie.release_date?.slice(0, 4) ?? 'Фильм'}</span>
                    <strong>{movie.title}</strong>
                  </div>
                </div>
              ) : (
                <div className="match-media-frame match-poster-fallback">
                  <div className="match-media-badges-top">
                    <span className="match-float-pill accent">🎬 ВЫБОР ВЕЧЕРА</span>
                    {movie?.vote_average ? <span className="match-float-pill">★ {movie.vote_average.toFixed(1)}</span> : null}
                  </div>
                  <span>{movie?.title ?? 'TasteSync Match'}</span>
                </div>
              )}
            </div>

            <div className="match-details-col">
              <div className="match-details-top">
                <span className="match-kicker">
                  {result?.kind === 'place' ? 'ТОЧКА НАЗНАЧЕНИЯ' : 'ФИЛЬМ НА СЕГОДНЯ'}
                  {room.members.length > 0 ? ` · ${room.members.length} УЧАСТН.` : ''}
                </span>
                <h2>{place ? place.name : movie?.title ?? 'Ваш выбор'}</h2>

                {place && tags.length > 0 && (
                  <div className="tag-row">
                    {tags.slice(0, 4).map((tag) => (
                      <span className="tag dark" key={tag}>
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                {movie && movie.genres.length > 0 && (
                  <div className="tag-row">
                    {movie.genres.slice(0, 4).map((g) => (
                      <span className="tag dark" key={g.id}>
                        {g.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {result?.kind === 'place' && place ? (
                <>
                  <div className="match-facts-grid">
                    <div className="match-fact-tile">
                      <span>АДРЕС</span>
                      <strong>{place.address || 'Точка на карте OpenStreetMap'}</strong>
                    </div>
                    {place.opening_hours && (
                      <div className="match-fact-tile">
                        <span>ЧАСЫ РАБОТЫ</span>
                        <strong>{place.opening_hours}</strong>
                      </div>
                    )}
                    {place.phone && (
                      <a className="match-fact-tile link" href={`tel:${place.phone}`}>
                        <span>ТЕЛЕФОН</span>
                        <strong>{place.phone}</strong>
                      </a>
                    )}
                    {place.price_level && (
                      <div className="match-fact-tile">
                        <span>ЧЕК</span>
                        <strong>{place.price_level}</strong>
                      </div>
                    )}
                  </div>

                  <div className="match-action-dock">
                    {googleMapUrl && (
                      <a className="btn btn-primary" href={googleMapUrl} target="_blank" rel="noreferrer">
                        Google Карты <span>→</span>
                      </a>
                    )}
                    {yandexMapUrl && (
                      <a className="btn btn-dark" href={yandexMapUrl} target="_blank" rel="noreferrer">
                        Яндекс Карты <span>↗</span>
                      </a>
                    )}
                    {place.website && (
                      <a className="btn btn-ghost" href={place.website} target="_blank" rel="noreferrer">
                        Сайт ↗
                      </a>
                    )}
                    <button className="btn btn-ghost" onClick={() => void shareMatch()}>
                      {shared ? 'Скопировано ✓' : 'Поделиться ↗'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="match-overview">
                    {movie?.overview || 'Все участники комнаты выбрали этот фильм. Самое время готовить попкорн!'}
                  </p>
                  <div className="match-facts-grid compact">
                    <div className="match-fact-tile">
                      <span>РЕЙТИНГ</span>
                      <strong>{movie?.vote_average ? `★ ${movie.vote_average.toFixed(1)} / 10` : '—'}</strong>
                    </div>
                    <div className="match-fact-tile">
                      <span>ГОД</span>
                      <strong>{movie?.release_date?.slice(0, 4) ?? '—'}</strong>
                    </div>
                    <div className="match-fact-tile">
                      <span>ОЦЕНОК</span>
                      <strong>{movie?.vote_count ? movie.vote_count.toLocaleString('ru-RU') : '—'}</strong>
                    </div>
                  </div>
                  <div className="match-action-dock">
                    {movie?.trailer_url && (
                      <a className="btn btn-primary" href={movie.trailer_url} target="_blank" rel="noreferrer">
                        ▶ Смотреть трейлер <span>↗</span>
                      </a>
                    )}
                    <button className="btn btn-dark" onClick={() => void shareMatch()}>
                      {shared ? 'Ссылка скопирована ✓' : 'Поделиться фильмом ↗'}
                    </button>
                  </div>
                </>
              )}

              <div className="match-footer-bar">
                <span className="eyebrow">СОВПАДЕНИЕ СОХРАНЕНО В ИСТОРИИ</span>
                <button className="btn btn-ghost" onClick={onBack}>
                  ← На главную
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

function Settings({
  user,
  theme,
  onToggleTheme,
  token,
  onBack,
  onLogout,
  onEditAge,
}: {
  user: User | null;
  theme: Theme;
  onToggleTheme: () => void;
  token: string;
  onBack: () => void;
  onLogout: () => void;
  onEditAge: () => void;
}) {
  const age = user?.birth_date ? calculateAge(user.birth_date) : null;
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordDone, setPasswordDone] = useState(false);
  return (
    <Shell
      eyebrow="ACCOUNT"
      title={
        <>
          Ваш <span>профиль.</span>
        </>
      }
      subtitle="Возраст определяет, можно ли показывать вам контент 18+. Настройка сохраняется в аккаунте."
      onBrandClick={onBack}
      actions={
        <button className="nav-link" onClick={onBack}>
          ← назад
        </button>
      }
    >
      <div className="profile-card">
        <div className="profile-avatar large">{(user?.username ?? 'U').slice(0, 1).toUpperCase()}</div>
        <div>
          <span className="eyebrow">USERNAME</span>
          <h2>{user?.username}</h2>
          <p>{user?.email}</p>
        </div>
      </div>
      <div className="settings-grid">
        <button className="settings-row" onClick={onEditAge}>
          Возраст и цензура <span>{age === null ? 'указать →' : `${age} лет →`}</span>
        </button>
        <button
          className="settings-row"
          onClick={() => {
            setPasswordDone(false);
            setPasswordError('');
            setPasswordOpen(true);
          }}
        >
          Сменить пароль <span>→</span>
        </button>
        <button className="settings-row" onClick={onToggleTheme}>
          Тема оформления <span>{theme === 'light' ? 'светлая · переключить' : 'тёмная · переключить'}</span>
        </button>
        <button className="settings-row danger" onClick={onLogout}>
          Выйти из аккаунта <span>→</span>
        </button>
      </div>
      {passwordOpen && (
        <PasswordModal
          token={token}
          onClose={() => setPasswordOpen(false)}
          onError={setPasswordError}
          onSuccess={() => {
            setPasswordDone(true);
            setPasswordOpen(false);
          }}
        />
      )}
      {(passwordError || passwordDone) && (
        <div className={`age-result ${passwordDone ? 'adult' : 'minor'}`} style={{ marginTop: 14 }}>
          {passwordDone ? 'Пароль обновлён ✓' : passwordError}
        </div>
      )}
    </Shell>
  );
}

function PasswordModal({
  token,
  onClose,
  onError,
  onSuccess,
}: {
  token: string;
  onClose: () => void;
  onError: (message: string) => void;
  onSuccess: () => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    onError('');
    if (next.length < 8) {
      onError('Новый пароль должен быть не короче 8 символов.');
      return;
    }
    if (next !== confirm) {
      onError('Новые пароли не совпадают.');
      return;
    }
    setBusy(true);
    try {
      await request('/users/me/password', { method: 'PATCH', body: JSON.stringify({ current_password: current, new_password: next }) }, token);
      setBusy(false);
      onSuccess();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Не удалось сменить пароль');
      setBusy(false);
    }
  };
  return (
    <Modal title="Смена пароля" onClose={onClose}>
      <label>
        Текущий пароль
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
      </label>
      <label>
        Новый пароль
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} placeholder="минимум 8 символов" />
      </label>
      <label>
        Повторите новый пароль
        <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </label>
      <button className="btn btn-primary wide" disabled={busy || !current || !next || next !== confirm} onClick={submit}>
        {busy ? 'Сохраняем…' : 'Сменить пароль →'}
      </button>
    </Modal>
  );
}

function AgeGate({
  user,
  saving,
  required,
  onSave,
  onClose,
}: {
  user: User | null;
  saving: boolean;
  required: boolean;
  onSave: (birthDate: string) => void;
  onClose: () => void;
}) {
  const [birthDate, setBirthDate] = useState(user?.birth_date ?? '');
  const age = birthDate ? calculateAge(birthDate) : null;
  return (
    <Modal title={required ? 'Перед началом' : 'Возраст и цензура'} onClose={required ? undefined : onClose}>
      <div className="age-gate-copy">
        <span className="eyebrow">CONTENT FILTER</span>
        <h3>{required ? 'Сколько вам лет?' : 'Укажите дату рождения'}</h3>
        <p>
          {required
            ? 'Это нужно, чтобы не показывать фильмы 18+ пользователям младше 18 лет.'
            : 'Мы автоматически скрываем 18+ контент для пользователей младше 18 лет.'}
        </p>
      </div>
      <label>
        Дата рождения
        <input type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} max={new Date().toISOString().slice(0, 10)} />
      </label>
      {age !== null && (
        <div className={`age-result ${age >= 18 ? 'adult' : 'minor'}`}>
          {age} лет · {age >= 18 ? '18+ контент доступен' : '18+ контент скрыт'}
        </div>
      )}
      <button className="btn btn-primary wide" disabled={!birthDate || saving} onClick={() => onSave(birthDate)}>
        {saving ? 'Сохраняем…' : 'Сохранить возраст →'}
      </button>
    </Modal>
  );
}

function calculateAge(birthDate: string): number {
  const birth = new Date(`${birthDate}T00:00:00`);
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const month = today.getMonth() - birth.getMonth();
  if (month < 0 || (month === 0 && today.getDate() < birth.getDate())) age -= 1;
  return age;
}

function Modal({ title, onClose, children }: { title: string; onClose?: () => void; children: React.ReactNode }) {
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (onClose && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-top">
          <h2>{title}</h2>
          {onClose && (
            <button onClick={onClose} aria-label="Закрыть">
              ×
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

async function extractPalette(url: string): Promise<Palette> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const size = 32;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.drawImage(image, 0, 0, size, size);
        const pixels = ctx.getImageData(0, 0, size, size).data;
        const bins = new Map<string, { weight: number; r: number; g: number; b: number }>();
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i];
          const g = pixels[i + 1];
          const b = pixels[i + 2];
          const a = pixels[i + 3];
          if (a < 180) continue;
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const brightness = (r + g + b) / 3;
          if (brightness < 28 || brightness > 245) continue;
          const saturation = max - min;
          const qr = Math.round(r / 24) * 24;
          const qg = Math.round(g / 24) * 24;
          const qb = Math.round(b / 24) * 24;
          const key = `${qr}-${qg}-${qb}`;
          const weight = 1 + saturation / 255;
          const old = bins.get(key);
          bins.set(
            key,
            old
              ? { weight: old.weight + weight, r: old.r + r * weight, g: old.g + g * weight, b: old.b + b * weight }
              : { weight, r: r * weight, g: g * weight, b: b * weight }
          );
        }
        const ranked = [...bins.values()].sort((a, b) => b.weight - a.weight).slice(0, 4);
        if (!ranked.length) throw new Error('No usable colors');
        const colors = ranked.map((item) => {
          const r = Math.round(item.r / item.weight);
          const g = Math.round(item.g / item.weight);
          const b = Math.round(item.b / item.weight);
          return { r, g, b, hex: rgbToHex(r, g, b) };
        });
        const primary = colors[0].hex;
        const secondary = (colors[1] ?? colors[0]).hex;
        const luminance = (colors[0].r * 299 + colors[0].g * 587 + colors[0].b * 114) / 1000;
        resolve({
          primary,
          secondary,
          glow: `rgba(${colors[0].r}, ${colors[0].g}, ${colors[0].b}, .32)`,
          ink: luminance > 150 ? '#121212' : '#ffffff',
        });
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => reject(new Error('Poster CORS prevented palette extraction'));
    image.src = url;
  });
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, '0'))
      .join('')
  );
}

export { App };

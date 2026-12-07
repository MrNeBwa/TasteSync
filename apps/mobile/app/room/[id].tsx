import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import { Button, ErrorBox, Loading, TopBar, TopBarIconButton, type Palette } from '../../src/components/Ui';
import { useTheme } from '../../src/store/ThemeContext';
import { geocodeCityMobile, PRESET_CITIES, request, type Room, type SearchMode } from '../../src/lib/api';
import { getSavedLocation, getWsUrl, saveLocation, type SavedLocation } from '../../src/lib/config';
import { useAuth } from '../../src/store/AuthContext';

export function getJoinUrl(code: string): string {
  return `https://tastesync.app/join/${code}`;
}

const MODE_LABELS: Record<SearchMode, { title: string; icon: string; badge: string }> = {
  movies: { title: 'Фильмы', icon: '🎬', badge: 'MOVIES' },
  restaurants: { title: 'Кафе и рестораны', icon: '🍽', badge: 'FOOD' },
  entertainment: { title: 'Развлечения', icon: '🎭', badge: 'PLAY' },
};

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { token, user } = useAuth();
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const s = makeStyles(palette);

  const [room, setRoom] = useState<Room | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [wsOnline, setWsOnline] = useState(false);
  const [location, setLocation] = useState<SavedLocation>(getSavedLocation);
  const [cityQuery, setCityQuery] = useState('');
  const [citySearching, setCitySearching] = useState(false);

  const navigated = useRef(false);
  function goToSession(sessionId: string | undefined | null) {
    if (!sessionId || navigated.current) return;
    navigated.current = true;
    router.replace(`/session/${sessionId}`);
  }

  async function load() {
    try {
      const fresh = await request<Room>(`/rooms/${id}`, {}, token);
      setRoom(fresh);
      if (fresh.active_session_id) goToSession(fresh.active_session_id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка комнаты');
    }
  }

  useEffect(() => {
    void load();
  }, [id]);

  useEffect(() => {
    if (!room?.id || !token) return;
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(`${getWsUrl()}/ws/rooms/${room.id}?token=${encodeURIComponent(token)}`);
      ws.onopen = () => {
        if (!closed) setWsOnline(true);
      };
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (
            (m.type === 'ROOM_READY_CHANGED' || m.type === 'ROOM_TASK_CHANGED' || m.type === 'ROOM_MEMBER_JOINED') &&
            m.payload
          ) {
            setRoom(m.payload);
            if (m.payload.active_session_id) goToSession(m.payload.active_session_id);
          }
          if (m.type === 'ROOM_MEMBER_LEFT') {
            void load();
          }
          if (m.type === 'SESSION_STARTED' && m.payload) {
            goToSession(m.payload.session_id);
          }
        } catch {
          // Ignore malformed WS frames
        }
      };
      ws.onclose = () => {
        if (!closed) {
          setWsOnline(false);
          reconnectTimer = setTimeout(connect, 3500);
        }
      };
      ws.onerror = () => {
        if (!closed) setWsOnline(false);
      };
    };

    connect();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      closed = true;
      setWsOnline(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(timer);
      ws?.close();
    };
  }, [room?.id, token]);

  async function ready(v: boolean) {
    try {
      setError('');
      const r = await request<{ room: Room }>(`/rooms/${id}/ready?ready=${v}`, { method: 'PATCH' }, token);
      setRoom(r.room);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось изменить готовность');
    }
  }

  async function changeTask(nextTask: SearchMode) {
    if (!room || room.task === nextTask) return;
    try {
      setError('');
      const updated = await request<Room>(
        `/rooms/${id}/task`,
        {
          method: 'PATCH',
          body: JSON.stringify({ task: nextTask }),
        },
        token,
      );
      setRoom(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось изменить категорию');
    }
  }

  async function selectCity(loc: SavedLocation) {
    const saved = await saveLocation(loc);
    setLocation(saved);
  }

  async function searchCity() {
    if (!cityQuery.trim()) return;
    setCitySearching(true);
    setError('');
    try {
      const found = await geocodeCityMobile(cityQuery.trim());
      if (!found) {
        setError('Город не найден');
      } else {
        await selectCity(found);
        setCityQuery('');
      }
    } finally {
      setCitySearching(false);
    }
  }

  async function start() {
    setStarting(true);
    setError('');
    try {
      const r = await request<{ session_id?: string; id?: string }>(`/rooms/${id}/start`, { method: 'POST' }, token);
      goToSession(r.session_id ?? r.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось начать сессию');
    } finally {
      setStarting(false);
    }
  }

  async function leave() {
    try {
      await request(`/rooms/${id}/members/me`, { method: 'DELETE' }, token);
      router.replace('/home');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось выйти из комнаты');
    }
  }

  async function shareRoom() {
    if (!room) return;
    try {
      await Share.share({
        message: `Присоединяйся к комнате «${room.name}» в TasteSync! Код: ${room.code} — ${getJoinUrl(room.code)}`,
      });
    } catch {
      // Ignore share cancellation
    }
  }

  if (!room) {
    return error ? (
      <View style={s.center}>
        <ErrorBox text={error} />
        <Button onPress={() => router.replace('/home')}>На главную</Button>
      </View>
    ) : (
      <Loading label="Подключаем комнату…" />
    );
  }

  const me = room.members.find((m) => m.user_id === user?.id);
  const isOwner = room.owner_id === user?.id;
  const allReady = room.members.length > 0 && room.members.every((m) => m.is_ready);
  const readyCount = room.members.filter((m) => m.is_ready).length;
  const currentTask: SearchMode = room.task ?? 'movies';

  return (
    <View style={s.screen}>
      <TopBar
        title={`Комната · ${room.code}`}
        left={<TopBarIconButton label="←" onPress={() => router.replace('/home')} />}
        right={
          <View style={[s.liveDot, wsOnline && s.liveDotOnline]}>
            <Text style={[s.liveDotText, wsOnline && s.liveDotTextOnline]}>{wsOnline ? 'LIVE' : '…'}</Text>
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={[s.content, { paddingBottom: Math.max(insets.bottom, 24) + 28 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={s.heroBlock}>
          <Text style={s.title}>{room.name}</Text>
          <View style={s.statusRow}>
            <Text style={s.status}>{allReady ? 'ВСЕ ГОТОВЫ ✓' : `${readyCount}/${room.members.length} ГОТОВЫ`}</Text>
            <Text style={s.taskBadge}>
              {MODE_LABELS[currentTask].icon} {MODE_LABELS[currentTask].badge}
            </Text>
          </View>
        </View>

        <View style={s.card}>
          <Text style={s.kicker}>{isOwner ? 'КАТЕГОРИЯ ПОИСКА' : 'ЧТО ИЩЕМ (ВЫБИРАЕТ ВЛАДЕЛЕЦ)'}</Text>
          <View style={s.modeRow}>
            {(['movies', 'restaurants', 'entertainment'] as SearchMode[]).map((mode) => {
              const active = currentTask === mode;
              return (
                <Pressable
                  key={mode}
                  disabled={!isOwner}
                  onPress={() => void changeTask(mode)}
                  style={[s.modePill, active && s.modePillActive, !isOwner && !active && { opacity: 0.45 }]}
                >
                  <Text style={[s.modePillText, active && s.modePillTextActive]}>
                    {MODE_LABELS[mode].icon} {MODE_LABELS[mode].title}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {currentTask !== 'movies' && (
          <View style={s.card}>
            <Text style={s.kicker}>ЛОКАЦИЯ: {location.city.toUpperCase()}</Text>
            <View style={s.cityChips}>
              {PRESET_CITIES.map((c) => {
                const active = c.city === location.city;
                return (
                  <Pressable key={c.city} onPress={() => void selectCity(c)} style={[s.cityChip, active && s.cityChipActive]}>
                    <Text style={[s.cityChipText, active && s.cityChipTextActive]}>{c.city}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={s.citySearchRow}>
              <TextInput
                value={cityQuery}
                onChangeText={setCityQuery}
                placeholder="Другой город…"
                placeholderTextColor={palette.muted}
                style={s.cityInput}
                onSubmitEditing={() => void searchCity()}
              />
              <Pressable style={s.citySearchBtn} onPress={() => void searchCity()} disabled={citySearching}>
                <Text style={s.citySearchBtnText}>{citySearching ? '…' : 'Найти'}</Text>
              </Pressable>
            </View>
          </View>
        )}

        <View style={s.members}>
          <Text style={s.kicker}>УЧАСТНИКИ ({room.members.length})</Text>
          {room.members.map((m) => (
            <View key={m.user_id} style={s.member}>
              <View style={s.avatar}>
                <Text style={{ color: '#111111', fontWeight: '900', fontSize: 16 }}>
                  {m.username.slice(0, 1).toUpperCase()}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.name}>
                  {m.username}
                  {m.user_id === user?.id ? ' (вы)' : ''}
                </Text>
                <Text style={s.role}>{m.role === 'OWNER' ? 'Владелец комнаты' : 'Участник'}</Text>
              </View>
              <Text style={[s.ready, m.is_ready && s.readyOn]}>{m.is_ready ? 'ГОТОВ ✓' : 'ОЖИДАЕТ'}</Text>
            </View>
          ))}
        </View>

        {error ? <ErrorBox text={error} /> : null}

        {me ? (
          <Button variant={me.is_ready ? 'secondary' : 'primary'} onPress={() => void ready(!me.is_ready)}>
            {me.is_ready ? 'Снять готовность' : 'Я готов ✓'}
          </Button>
        ) : null}

        {isOwner ? (
          <Button variant="dark" disabled={!allReady || starting} onPress={() => void start()}>
            {starting ? 'Запускаем…' : 'Начать сессию →'}
          </Button>
        ) : (
          <Text style={s.wait}>Ожидаем, пока владелец запустит сессию…</Text>
        )}

        <View style={s.qr}>
          <Text style={s.kicker}>ПРИГЛАШЕНИЕ ПО QR</Text>
          <View style={s.qrBox}>
            <QRCode value={getJoinUrl(room.code)} size={168} />
          </View>
          <Text style={s.qrCodeBig}>{room.code}</Text>
          <Button compact variant="secondary" onPress={() => void shareRoom()} style={{ width: '100%' }}>
            Поделиться приглашением ↗
          </Button>
        </View>

        {me?.role !== 'OWNER' ? (
          <Button compact variant="danger" onPress={() => void leave()}>
            Покинуть комнату
          </Button>
        ) : null}
      </ScrollView>
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.paper },
    content: { padding: 18, gap: 14 },
    center: { flex: 1, backgroundColor: c.paper, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 12 },
    heroBlock: { gap: 8 },
    kicker: { fontSize: 11, letterSpacing: 1.8, color: c.muted, fontWeight: '800' },
    title: { fontSize: 34, fontWeight: '900', letterSpacing: -1.2, color: c.ink },
    statusRow: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    status: {
      backgroundColor: c.yellow,
      borderWidth: 2,
      borderColor: '#111111',
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 5,
      fontSize: 11,
      fontWeight: '900',
      color: '#111111',
      overflow: 'hidden',
    },
    taskBadge: {
      backgroundColor: c.pink,
      borderWidth: 2,
      borderColor: '#111111',
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 5,
      fontSize: 11,
      fontWeight: '900',
      color: '#111111',
      overflow: 'hidden',
    },
    liveDot: {
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1.5,
      borderColor: '#111111',
      backgroundColor: c.paper,
    },
    liveDotOnline: {
      backgroundColor: '#D7F5D2',
    },
    liveDotText: { fontSize: 10, fontWeight: '900', color: c.muted },
    liveDotTextOnline: { color: '#145812' },
    card: {
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 20,
      backgroundColor: c.surface,
      padding: 14,
      gap: 10,
    },
    modeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    modePill: {
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 9,
      backgroundColor: c.surfaceSoft,
    },
    modePillActive: { backgroundColor: c.yellow, borderColor: '#111111' },
    modePillText: { fontSize: 13, fontWeight: '800', color: c.ink },
    modePillTextActive: { color: '#111111' },
    cityChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    cityChip: {
      borderWidth: 1.5,
      borderColor: c.border,
      borderRadius: 999,
      paddingHorizontal: 11,
      paddingVertical: 6,
      backgroundColor: c.surfaceSoft,
    },
    cityChipActive: { backgroundColor: c.yellow, borderColor: '#111111' },
    cityChipText: { fontSize: 12, fontWeight: '700', color: c.ink },
    cityChipTextActive: { color: '#111111', fontWeight: '900' },
    citySearchRow: { flexDirection: 'row', gap: 8 },
    cityInput: {
      flex: 1,
      height: 44,
      borderWidth: 2,
      borderColor: c.soft,
      borderRadius: 12,
      paddingHorizontal: 12,
      fontSize: 14,
      color: c.ink,
      backgroundColor: c.paper,
    },
    citySearchBtn: {
      borderWidth: 2,
      borderColor: '#111111',
      borderRadius: 12,
      paddingHorizontal: 14,
      justifyContent: 'center',
      backgroundColor: c.yellow,
    },
    citySearchBtnText: { fontWeight: '900', color: '#111111' },
    members: { gap: 9 },
    member: {
      minHeight: 68,
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 18,
      backgroundColor: c.surface,
      padding: 12,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    avatar: {
      width: 42,
      height: 42,
      borderRadius: 21,
      borderWidth: 2,
      borderColor: '#111111',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.pink,
    },
    name: { fontSize: 16, fontWeight: '900', color: c.ink },
    role: { fontSize: 12, color: c.muted, marginTop: 1 },
    ready: { fontSize: 11, fontWeight: '900', color: c.muted },
    readyOn: { color: c.successText },
    wait: { textAlign: 'center', color: c.muted, fontSize: 14, fontWeight: '700', paddingVertical: 6 },
    qr: {
      backgroundColor: c.surface,
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 22,
      alignItems: 'center',
      padding: 18,
      gap: 12,
    },
    qrBox: { padding: 12, backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 2, borderColor: '#111111' },
    qrCodeBig: { fontSize: 22, fontWeight: '900', letterSpacing: 3, color: c.ink },
  });
}

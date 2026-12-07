import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, ErrorBox, TopBar, TopBarIconButton, type Palette } from '../src/components/Ui';
import { QrScanModal } from '../src/components/QrScan';
import { request, type HistoryItem, type Room, type SearchMode } from '../src/lib/api';
import { useTheme } from '../src/store/ThemeContext';
import { useAuth } from '../src/store/AuthContext';

const MODES: Array<{ mode: SearchMode; icon: string; title: string; defaultName: string }> = [
  { mode: 'movies', icon: '🎬', title: 'Фильмы', defaultName: 'Вечер кино' },
  { mode: 'restaurants', icon: '🍽', title: 'Еда', defaultName: 'Где поужинать' },
  { mode: 'entertainment', icon: '🎭', title: 'Досуг', defaultName: 'Куда сходить' },
];

export default function Home() {
  const { token, user, offlineError, refreshMe } = useAuth();
  const { theme, palette, toggleTheme } = useTheme();
  const insets = useSafeAreaInsets();
  const s = makeStyles(palette);

  const [selectedMode, setSelectedMode] = useState<SearchMode>('movies');
  const [roomName, setRoomName] = useState('Вечер кино');
  const [nameTouched, setNameTouched] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (user && !user.birth_date) router.replace('/age-gate');
  }, [user?.birth_date]);

  const loadHistory = useCallback(async () => {
    if (!token) return;
    try {
      const data = await request<{ items: HistoryItem[] }>('/me/history?limit=6', {}, token);
      setHistory(data.items);
    } catch {
      // History is non-critical; ignore transient errors
    }
  }, [token]);

  useFocusEffect(
    useCallback(() => {
      void loadHistory();
    }, [loadHistory]),
  );

  async function onRefresh() {
    setRefreshing(true);
    setError('');
    try {
      await Promise.all([refreshMe().catch(() => undefined), loadHistory()]);
    } finally {
      setRefreshing(false);
    }
  }

  function pickMode(next: SearchMode) {
    setSelectedMode(next);
    if (!nameTouched) {
      const preset = MODES.find((m) => m.mode === next);
      if (preset) setRoomName(preset.defaultName);
    }
  }

  async function createRoom() {
    setBusy(true);
    setError('');
    try {
      const fallbackName = MODES.find((m) => m.mode === selectedMode)?.defaultName ?? 'Вечер кино';
      const room = await request<Room>(
        '/rooms',
        { method: 'POST', body: JSON.stringify({ name: roomName.trim() || fallbackName, task: selectedMode }) },
        token,
      );
      router.push(`/room/${room.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось создать комнату');
    } finally {
      setBusy(false);
    }
  }

  async function joinRoom(joinCode = code) {
    const cleaned = joinCode.trim().toUpperCase();
    if (cleaned.length < 4) {
      setError('Введите код комнаты (4–8 символов)');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const room = await request<Room>('/rooms/join', { method: 'POST', body: JSON.stringify({ code: cleaned }) }, token);
      setScanOpen(false);
      setCode('');
      router.push(`/room/${room.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось войти в комнату');
    } finally {
      setBusy(false);
    }
  }

  const initial = (user?.username ?? 'U').slice(0, 1).toUpperCase();

  return (
    <View style={s.screen}>
      <TopBar
        title={`TasteSync · ${user?.username ?? ''}`}
        left={<TopBarIconButton label={theme === 'dark' ? '☀' : '☾'} onPress={toggleTheme} />}
        right={<TopBarIconButton label={initial} accent onPress={() => router.push('/profile')} />}
      />

      <ScrollView
        contentContainerStyle={[s.body, { paddingBottom: Math.max(insets.bottom, 24) + 28 }]}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={palette.yellow} />}
      >
        {offlineError ? (
          <Pressable onPress={() => router.push('/profile')}>
            <ErrorBox text={`${offlineError}\nНажмите здесь, чтобы проверить адрес сервера API в профиле.`} />
          </Pressable>
        ) : null}

        <View style={s.hero}>
          <Text style={s.kicker}>ВЫБИРАЙТЕ ВМЕСТЕ</Text>
          <Text style={s.title}>
            Кино, еда или{'\n'}
            <Text style={s.titleHighlight}>развлечения.</Text>
          </Text>
        </View>

        <View style={s.card}>
          <Text style={s.kicker}>01 · НОВАЯ КОМНАТА</Text>
          <View style={s.modeRow}>
            {MODES.map((item) => {
              const active = selectedMode === item.mode;
              return (
                <Pressable
                  key={item.mode}
                  onPress={() => pickMode(item.mode)}
                  style={[s.modeChip, active && s.modeChipActive]}
                >
                  <Text style={s.modeIcon}>{item.icon}</Text>
                  <Text style={[s.modeLabel, active && s.modeLabelActive]}>{item.title}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={s.fieldLabel}>Название</Text>
          <TextInput
            value={roomName}
            onChangeText={(v) => {
              setNameTouched(true);
              setRoomName(v);
            }}
            placeholder="Вечер кино"
            placeholderTextColor={palette.muted}
            style={s.input}
          />
          <Button disabled={busy} onPress={() => void createRoom()}>
            {busy ? 'Создаём…' : 'Создать комнату →'}
          </Button>
        </View>

        <View style={s.card}>
          <Text style={s.kicker}>02 · ПРИСОЕДИНИТЬСЯ</Text>
          <Text style={s.fieldLabel}>Код комнаты</Text>
          <TextInput
            value={code}
            onChangeText={(v) => setCode(v.toUpperCase())}
            placeholder="K7P2QA"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={8}
            placeholderTextColor={palette.muted}
            style={s.input}
          />
          <View style={s.joinRow}>
            <Button variant="secondary" disabled={busy} onPress={() => void joinRoom()} style={{ flex: 1 }}>
              Войти по коду
            </Button>
            <Button variant="dark" disabled={busy} onPress={() => setScanOpen(true)} style={{ flex: 1 }}>
              Сканировать QR
            </Button>
          </View>
        </View>

        {error ? <ErrorBox text={error} /> : null}

        <View style={s.historySection}>
          <Text style={s.kicker}>НЕДАВНИЕ КОМНАТЫ</Text>
          {history.length === 0 ? (
            <View style={s.emptyHistory}>
              <Text style={s.emptyText}>Здесь появятся ваши комнаты и найденные совпадения.</Text>
            </View>
          ) : (
            history.map((item) => {
              const matchedPlaces = item.matched_places ?? [];
              const totalMatches = item.matched_movies.length + matchedPlaces.length;
              const modeInfo = MODES.find((m) => m.mode === (item.room_task ?? 'movies')) ?? MODES[0];
              return (
                <Pressable key={item.room_id} style={s.historyCard} onPress={() => void joinRoom(item.room_code)}>
                  <View style={s.historyHead}>
                    <Text style={s.historyName} numberOfLines={1}>
                      {modeInfo.icon} {item.room_name}
                    </Text>
                    <Text style={s.historyCode}>{item.room_code}</Text>
                  </View>
                  <Text style={s.historyMeta}>
                    {new Date(item.created_at).toLocaleDateString('ru-RU')} · {item.member_count} чел. ·{' '}
                    {totalMatches > 0 ? `${totalMatches} match` : item.room_status.toLowerCase()}
                  </Text>
                  {item.matched_movies.length > 0 ? (
                    <View style={s.posters}>
                      {item.matched_movies.slice(0, 3).map((movie) =>
                        movie.poster_url ? (
                          <Image key={movie.id} source={{ uri: movie.poster_url }} style={s.poster} />
                        ) : (
                          <View key={movie.id} style={[s.poster, s.posterFallback]}>
                            <Text style={s.posterFallbackText} numberOfLines={3}>
                              {movie.title}
                            </Text>
                          </View>
                        ),
                      )}
                    </View>
                  ) : matchedPlaces.length > 0 ? (
                    <View style={s.placeRow}>
                      {matchedPlaces.slice(0, 2).map((pl) => (
                        <Text key={pl.id} style={s.placeTag} numberOfLines={1}>
                          📍 {pl.name}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </Pressable>
              );
            })
          )}
        </View>
      </ScrollView>

      <QrScanModal
        visible={scanOpen}
        onClose={() => setScanOpen(false)}
        onScanned={(scannedCode) => {
          setError('');
          void joinRoom(scannedCode);
        }}
      />
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.paper },
    body: { padding: 18, gap: 16 },
    hero: { paddingVertical: 6, gap: 6 },
    kicker: { fontSize: 11, letterSpacing: 1.8, color: c.muted, fontWeight: '800' },
    title: { fontSize: 36, fontWeight: '900', letterSpacing: -1.4, lineHeight: 40, color: c.ink },
    titleHighlight: { color: c.pink },
    card: {
      backgroundColor: c.surface,
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 22,
      padding: 16,
      gap: 11,
    },
    modeRow: { flexDirection: 'row', gap: 8 },
    modeChip: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingVertical: 11,
      borderRadius: 14,
      borderWidth: 2,
      borderColor: c.border,
      backgroundColor: c.surfaceSoft,
    },
    modeChipActive: {
      backgroundColor: c.yellow,
      borderColor: '#111111',
    },
    modeIcon: { fontSize: 20 },
    modeLabel: { fontSize: 13, fontWeight: '800', color: c.ink },
    modeLabelActive: { color: '#111111' },
    fieldLabel: { fontSize: 13, fontWeight: '800', color: c.ink },
    input: {
      height: 50,
      borderWidth: 2,
      borderColor: c.soft,
      borderRadius: 14,
      paddingHorizontal: 14,
      fontSize: 16,
      backgroundColor: c.paper,
      color: c.ink,
    },
    joinRow: { flexDirection: 'row', gap: 10 },
    historySection: { gap: 10, marginTop: 4 },
    emptyHistory: {
      borderWidth: 2,
      borderColor: c.soft,
      borderStyle: 'dashed',
      borderRadius: 18,
      padding: 18,
      alignItems: 'center',
    },
    emptyText: { color: c.muted, fontSize: 14, textAlign: 'center' },
    historyCard: {
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 18,
      backgroundColor: c.surface,
      padding: 14,
      gap: 8,
    },
    historyHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    historyName: { fontSize: 16, fontWeight: '900', color: c.ink, flex: 1 },
    historyCode: {
      fontSize: 12,
      fontWeight: '900',
      color: '#111111',
      backgroundColor: c.yellow,
      borderWidth: 1.5,
      borderColor: '#111111',
      borderRadius: 999,
      paddingHorizontal: 9,
      paddingVertical: 3,
      overflow: 'hidden',
    },
    historyMeta: { fontSize: 12, fontWeight: '600', color: c.muted },
    posters: { flexDirection: 'row', gap: 8 },
    poster: { width: 64, height: 96, borderRadius: 10, borderWidth: 1.5, borderColor: c.border, backgroundColor: '#222' },
    posterFallback: { alignItems: 'center', justifyContent: 'center', padding: 6 },
    posterFallbackText: { color: '#fff', fontSize: 10, fontWeight: '700', textAlign: 'center' },
    placeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    placeTag: {
      fontSize: 12,
      fontWeight: '800',
      color: c.ink,
      backgroundColor: c.surfaceSoft,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 5,
      overflow: 'hidden',
    },
  });
}

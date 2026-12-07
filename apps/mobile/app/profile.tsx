import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, ErrorBox, SuccessBox, TopBar, TopBarIconButton, type Palette } from '../src/components/Ui';
import { ServerConfigPanel } from '../src/components/ServerPanel';
import { request, type HistoryItem, type Room, type User } from '../src/lib/api';
import { saveUser } from '../src/lib/auth';
import { useTheme } from '../src/store/ThemeContext';
import { useAuth } from '../src/store/AuthContext';

export default function Profile() {
  const { token, user, refreshMe, logout } = useAuth();
  const { theme, palette, toggleTheme } = useTheme();
  const insets = useSafeAreaInsets();
  const s = makeStyles(palette);

  const [birthDate, setBirthDate] = useState(user?.birth_date ?? '');
  const [ageSaved, setAgeSaved] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordDone, setPasswordDone] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<HistoryItem[]>([]);

  useEffect(() => {
    let active = true;
    request<{ items: HistoryItem[] }>('/me/history?limit=10', {}, token)
      .then((data) => {
        if (active) setHistory(data.items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [token]);

  async function saveAge() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return setError('Формат даты: ГГГГ-ММ-ДД');
    try {
      setError('');
      setAgeSaved(false);
      const updated = await request<User>('/users/me/age', { method: 'PATCH', body: JSON.stringify({ birth_date: birthDate }) }, token);
      await saveUser(updated);
      await refreshMe();
      setAgeSaved(true);
      setTimeout(() => setAgeSaved(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить дату рождения');
    }
  }

  async function changePassword() {
    setError('');
    setPasswordDone(false);
    if (next.length < 8) return setError('Новый пароль — минимум 8 символов.');
    if (next !== confirm) return setError('Новые пароли не совпадают.');
    setPasswordBusy(true);
    try {
      await request(
        '/users/me/password',
        {
          method: 'PATCH',
          body: JSON.stringify({ current_password: current, new_password: next }),
        },
        token,
      );
      setCurrent('');
      setNext('');
      setConfirm('');
      setPasswordDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сменить пароль');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function openHistoryRoom(code: string) {
    try {
      setError('');
      const room = await request<Room>('/rooms/join', { method: 'POST', body: JSON.stringify({ code }) }, token);
      router.push(`/room/${room.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось открыть комнату');
    }
  }

  return (
    <View style={s.screen}>
      <TopBar
        title="Профиль"
        left={<TopBarIconButton label="←" onPress={() => router.back()} />}
        right={<TopBarIconButton label={theme === 'dark' ? '☀' : '☾'} onPress={toggleTheme} />}
      />

      <ScrollView
        contentContainerStyle={[s.body, { paddingBottom: Math.max(insets.bottom, 24) + 32 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={s.profileCard}>
          <View style={s.avatarCircle}>
            <Text style={s.avatarLetter}>{(user?.username ?? 'U').slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.username}>{user?.username}</Text>
            <Text style={s.email}>{user?.email}</Text>
          </View>
        </View>

        {error ? <ErrorBox text={error} /> : null}

        <View style={s.card}>
          <Text style={s.kicker}>ОФОРМЛЕНИЕ И ВОЗРАСТ</Text>
          <Pressable style={s.row} onPress={toggleTheme}>
            <Text style={s.rowLabel}>Тема оформления</Text>
            <Text style={[s.rowValue, { color: palette.pink }]}>
              {theme === 'dark' ? 'Тёмная' : 'Светлая'} · сменить
            </Text>
          </Pressable>
          <Text style={s.label}>Дата рождения (ГГГГ-ММ-ДД)</Text>
          <TextInput
            value={birthDate}
            onChangeText={setBirthDate}
            placeholder="2005-08-17"
            placeholderTextColor={palette.muted}
            style={s.input}
          />
          {ageSaved ? <SuccessBox text="Дата рождения обновлена ✓" /> : null}
          <Button compact onPress={() => void saveAge()}>
            Сохранить дату
          </Button>
        </View>

        <View style={s.card}>
          <Text style={s.kicker}>СЕРВЕР API</Text>
          <ServerConfigPanel />
        </View>

        <View style={s.card}>
          <Text style={s.kicker}>СМЕНА ПАРОЛЯ</Text>
          <TextInput
            value={current}
            onChangeText={setCurrent}
            placeholder="Текущий пароль"
            secureTextEntry
            placeholderTextColor={palette.muted}
            style={s.input}
          />
          <TextInput
            value={next}
            onChangeText={setNext}
            placeholder="Новый пароль (минимум 8 символов)"
            secureTextEntry
            placeholderTextColor={palette.muted}
            style={s.input}
          />
          <TextInput
            value={confirm}
            onChangeText={setConfirm}
            placeholder="Повторите новый пароль"
            secureTextEntry
            placeholderTextColor={palette.muted}
            style={s.input}
          />
          {passwordDone ? <SuccessBox text="Пароль обновлён ✓" /> : null}
          <Button compact variant="secondary" disabled={passwordBusy} onPress={() => void changePassword()}>
            {passwordBusy ? 'Сохраняем…' : 'Сменить пароль'}
          </Button>
        </View>

        <View style={s.section}>
          <Text style={s.kicker}>ИСТОРИЯ КОМНАТ</Text>
          {history.length === 0 ? (
            <Text style={s.hint}>Здесь появятся комнаты и найденные совпадения.</Text>
          ) : (
            history.map((item) => {
              const matchedPlaces = item.matched_places ?? [];
              const totalMatches = item.matched_movies.length + matchedPlaces.length;
              return (
                <Pressable key={item.room_id} style={s.historyCard} onPress={() => void openHistoryRoom(item.room_code)}>
                  <View style={s.historyHead}>
                    <Text style={s.historyName} numberOfLines={1}>
                      {item.room_name}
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
                            <Text style={s.posterFallbackText}>{movie.title}</Text>
                          </View>
                        ),
                      )}
                    </View>
                  ) : matchedPlaces.length > 0 ? (
                    <View style={s.placeList}>
                      {matchedPlaces.slice(0, 3).map((pl) => (
                        <Text key={pl.id} style={s.placeChip}>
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

        <Button
          variant="danger"
          onPress={async () => {
            await logout();
            router.replace('/auth');
          }}
        >
          Выйти из аккаунта
        </Button>
      </ScrollView>
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.paper },
    body: { padding: 18, gap: 14 },
    profileCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      backgroundColor: c.surface,
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 22,
      padding: 16,
    },
    avatarCircle: {
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: c.pink,
      borderWidth: 2,
      borderColor: '#111111',
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarLetter: { fontSize: 26, fontWeight: '900', color: '#111111' },
    username: { fontSize: 24, fontWeight: '900', color: c.ink },
    email: { fontSize: 13, color: c.muted, marginTop: 2 },
    card: {
      backgroundColor: c.surface,
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 20,
      padding: 16,
      gap: 10,
    },
    section: { gap: 10, marginTop: 4 },
    kicker: { fontSize: 11, letterSpacing: 1.8, color: c.muted, fontWeight: '800' },
    label: { fontSize: 13, fontWeight: '800', color: c.ink },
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
    row: {
      minHeight: 50,
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 14,
      backgroundColor: c.paper,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    rowLabel: { fontSize: 15, fontWeight: '800', color: c.ink },
    rowValue: { fontSize: 13, fontWeight: '800' },
    hint: { color: c.muted, fontSize: 14, textAlign: 'center', padding: 12 },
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
      paddingHorizontal: 8,
      paddingVertical: 3,
      overflow: 'hidden',
    },
    historyMeta: { fontSize: 12, fontWeight: '600', color: c.muted },
    posters: { flexDirection: 'row', gap: 8 },
    poster: { width: 64, height: 96, borderRadius: 8, borderWidth: 1.5, borderColor: c.border, backgroundColor: '#222' },
    posterFallback: { alignItems: 'center', justifyContent: 'center', padding: 4 },
    posterFallbackText: { color: '#fff', fontSize: 9, textAlign: 'center' },
    placeList: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    placeChip: {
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

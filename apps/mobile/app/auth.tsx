import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, ErrorBox, type Palette } from '../src/components/Ui';
import { ServerConfigPanel } from '../src/components/ServerPanel';
import { getApiUrl } from '../src/lib/config';
import { useTheme } from '../src/store/ThemeContext';
import { useAuth } from '../src/store/AuthContext';

export default function AuthScreen() {
  const { login, register } = useAuth();
  const { theme, palette, toggleTheme } = useTheme();
  const insets = useSafeAreaInsets();
  const s = makeStyles(palette);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [serverOpen, setServerOpen] = useState(false);
  const [serverDisplay, setServerDisplay] = useState(getApiUrl);

  async function submit() {
    setError('');
    if (mode === 'register' && username.trim().length < 3) {
      return setError('Имя пользователя — минимум 3 символа.');
    }
    if (!email.trim().includes('@')) {
      return setError('Введите корректный email.');
    }
    if (mode === 'register' && password.length < 8) {
      return setError('Пароль — минимум 8 символов.');
    }
    setBusy(true);
    try {
      const me =
        mode === 'register'
          ? await register(username.trim(), email.trim(), password)
          : await login(email.trim(), password);
      router.replace(me.birth_date ? '/home' : '/age-gate');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось выполнить запрос');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={s.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[s.content, { paddingTop: insets.top + 18, paddingBottom: Math.max(insets.bottom, 24) + 20 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={s.topRow}>
          <View style={s.badge}>
            <Text style={s.badgeText}>T</Text>
          </View>
          <Pressable onPress={toggleTheme} style={s.themeBtn}>
            <Text style={s.themeBtnText}>{theme === 'dark' ? '☀' : '☾'}</Text>
          </Pressable>
        </View>

        <View style={s.brand}>
          <Text style={s.brandTitle}>Taste</Text>
          <View style={s.highlight}>
            <Text style={[s.brandTitle, { color: '#111111' }]}>Sync</Text>
          </View>
        </View>
        <Text style={s.subtitle}>
          Выбирайте фильмы, рестораны и развлечения с друзьями — без бесконечных споров.
        </Text>

        <View style={s.pillRow}>
          <Text style={s.pill}>🎬 Фильмы</Text>
          <Text style={s.pill}>🍽 Кафе</Text>
          <Text style={s.pill}>🎭 Досуг</Text>
        </View>

        <View style={s.card}>
          <View style={s.tabs}>
            <Pressable
              onPress={() => {
                setMode('login');
                setError('');
              }}
              style={[s.tabBtn, mode === 'login' && s.tabBtnActive]}
            >
              <Text style={[s.tabText, mode === 'login' && s.tabTextActive]}>Вход</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setMode('register');
                setError('');
              }}
              style={[s.tabBtn, mode === 'register' && s.tabBtnActive]}
            >
              <Text style={[s.tabText, mode === 'register' && s.tabTextActive]}>Регистрация</Text>
            </Pressable>
          </View>

          {mode === 'register' && (
            <TextInput
              value={username}
              onChangeText={setUsername}
              placeholder="Имя пользователя"
              placeholderTextColor={palette.muted}
              style={s.input}
            />
          )}
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="Email"
            placeholderTextColor={palette.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            style={s.input}
          />
          <View style={s.passWrap}>
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder={mode === 'register' ? 'Пароль (минимум 8 символов)' : 'Пароль'}
              placeholderTextColor={palette.muted}
              secureTextEntry={!showPass}
              style={[s.input, { flex: 1, borderWidth: 0, height: 50 }]}
            />
            <Pressable onPress={() => setShowPass((v) => !v)} style={s.passToggle}>
              <Text style={s.passToggleText}>{showPass ? 'Скрыть' : 'Показать'}</Text>
            </Pressable>
          </View>

          {error ? <ErrorBox text={error} /> : null}
          <Button onPress={() => void submit()} disabled={busy}>
            {busy ? 'Подключаем…' : mode === 'register' ? 'Создать аккаунт →' : 'Войти →'}
          </Button>
        </View>

        <Pressable onPress={() => setServerOpen((v) => !v)} style={s.serverToggle}>
          <Text style={s.serverToggleText}>
            ⚙ Сервер API: {serverDisplay.replace(/^https?:\/\//i, '')} {serverOpen ? '▲' : '▼'}
          </Text>
        </Pressable>

        {serverOpen && (
          <View style={s.card}>
            <Text style={s.serverTitle}>Подключение к серверу</Text>
            <ServerConfigPanel onSaved={(nextUrl) => setServerDisplay(nextUrl)} />
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.paper },
    content: { paddingHorizontal: 20, gap: 16 },
    topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    badge: {
      width: 44,
      height: 44,
      borderRadius: 13,
      backgroundColor: c.yellow,
      borderWidth: 2,
      borderColor: '#111111',
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeText: { fontSize: 22, fontWeight: '900', color: '#111111' },
    themeBtn: {
      width: 42,
      height: 42,
      borderRadius: 21,
      borderWidth: 2,
      borderColor: c.border,
      backgroundColor: c.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    themeBtnText: { fontSize: 18, color: c.ink },
    brand: { marginTop: 6, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 2 },
    brandTitle: { fontSize: 52, fontWeight: '900', letterSpacing: -2.5, color: c.ink },
    highlight: { backgroundColor: c.yellow, paddingHorizontal: 10, borderRadius: 12, borderWidth: 2, borderColor: '#111111' },
    subtitle: { fontSize: 16, color: c.muted, lineHeight: 23 },
    pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    pill: {
      fontSize: 12,
      fontWeight: '800',
      color: c.ink,
      backgroundColor: c.surface,
      borderWidth: 1.5,
      borderColor: c.border,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
      overflow: 'hidden',
    },
    card: {
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 24,
      backgroundColor: c.surface,
      padding: 18,
      gap: 12,
    },
    tabs: {
      flexDirection: 'row',
      backgroundColor: c.paper,
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 14,
      padding: 4,
      gap: 6,
    },
    tabBtn: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: 10,
      alignItems: 'center',
    },
    tabBtnActive: {
      backgroundColor: c.yellow,
    },
    tabText: { fontSize: 15, fontWeight: '800', color: c.muted },
    tabTextActive: { color: '#111111' },
    input: {
      height: 52,
      borderWidth: 2,
      borderColor: c.soft,
      borderRadius: 14,
      paddingHorizontal: 14,
      fontSize: 16,
      backgroundColor: c.paper,
      color: c.ink,
    },
    passWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 2,
      borderColor: c.soft,
      borderRadius: 14,
      backgroundColor: c.paper,
      paddingRight: 12,
    },
    passToggle: { paddingHorizontal: 6, paddingVertical: 8 },
    passToggleText: { fontSize: 13, fontWeight: '800', color: c.pink },
    serverToggle: {
      alignSelf: 'center',
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 999,
      backgroundColor: c.surfaceSoft,
      borderWidth: 1.5,
      borderColor: c.border,
    },
    serverToggleText: { fontSize: 12, fontWeight: '800', color: c.ink },
    serverTitle: { fontSize: 16, fontWeight: '900', color: c.ink },
  });
}

import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, ErrorBox, SuccessBox, type Palette } from '../src/components/Ui';
import { useTheme } from '../src/store/ThemeContext';
import { request, type User } from '../src/lib/api';
import { saveUser } from '../src/lib/auth';
import { useAuth } from '../src/store/AuthContext';

function formatDateInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
}

function calcAge(birthDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return null;
  const d = new Date(`${birthDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  if (age < 0 || age > 125) return null;
  return age;
}

export default function AgeGate() {
  const { token, user, refreshMe } = useAuth();
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const s = makeStyles(palette);
  const [date, setDate] = useState(user?.birth_date ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const age = calcAge(date);

  async function save() {
    if (age === null) return setError('Укажите корректную дату в формате ГГГГ-ММ-ДД');
    setBusy(true);
    setError('');
    try {
      const updated = await request<User>('/users/me/age', { method: 'PATCH', body: JSON.stringify({ birth_date: date }) }, token);
      await saveUser(updated);
      await refreshMe();
      router.replace('/home');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить дату рождения');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[s.wrap, { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 24) }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={s.card}>
          <Text style={s.kicker}>ПЕРЕД НАЧАЛОМ · CONTENT FILTER</Text>
          <Text style={s.title}>Сколько вам лет?</Text>
          <Text style={s.copy}>
            Укажите дату рождения один раз — мы автоматически скрываем фильмы 18+ для пользователей младше 18 лет.
          </Text>
          <Text style={s.label}>Дата рождения (ГГГГ-ММ-ДД)</Text>
          <TextInput
            value={date}
            onChangeText={(v) => setDate(formatDateInput(v))}
            placeholder="2002-08-17"
            placeholderTextColor={palette.muted}
            keyboardType="number-pad"
            maxLength={10}
            style={s.input}
          />
          {age !== null ? (
            age >= 18 ? (
              <SuccessBox text={`${age} лет · контент 18+ доступен`} />
            ) : (
              <ErrorBox text={`${age} лет · контент 18+ будет автоматически скрыт`} />
            )
          ) : null}
          {error ? <ErrorBox text={error} /> : null}
          <Button onPress={() => void save()} disabled={busy || age === null}>
            {busy ? 'Сохраняем…' : 'Продолжить →'}
          </Button>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.yellow },
    wrap: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
    card: {
      width: '100%',
      maxWidth: 440,
      borderWidth: 2,
      borderColor: '#111111',
      borderRadius: 26,
      padding: 24,
      backgroundColor: c.surface,
      gap: 14,
    },
    kicker: { fontSize: 11, letterSpacing: 1.8, color: c.muted, fontWeight: '800' },
    title: { fontSize: 34, fontWeight: '900', letterSpacing: -1.2, color: c.ink },
    copy: { fontSize: 15, lineHeight: 22, color: c.muted },
    label: { fontSize: 13, fontWeight: '800', color: c.ink },
    input: {
      height: 54,
      borderWidth: 2,
      borderColor: c.soft,
      borderRadius: 14,
      paddingHorizontal: 14,
      fontSize: 20,
      fontWeight: '700',
      backgroundColor: c.paper,
      color: c.ink,
    },
  });
}

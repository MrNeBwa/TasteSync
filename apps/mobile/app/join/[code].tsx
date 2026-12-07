import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, ErrorBox, Loading } from '../../src/components/Ui';
import { request, type Room } from '../../src/lib/api';
import { useAuth } from '../../src/store/AuthContext';
import { useTheme } from '../../src/store/ThemeContext';

export default function JoinByLinkScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { loading, token, user } = useAuth();
  const { palette } = useTheme();
  const [error, setError] = useState('');

  useEffect(() => {
    if (loading) return;
    if (!user || !token) {
      router.replace('/auth');
      return;
    }
    const clean = (code ?? '').trim().toUpperCase();
    if (!clean) {
      router.replace('/home');
      return;
    }
    request<Room>('/rooms/join', { method: 'POST', body: JSON.stringify({ code: clean }) }, token)
      .then((room) => router.replace(`/room/${room.id}`))
      .catch((err) => setError(err instanceof Error ? err.message : 'Не удалось войти в комнату'));
  }, [loading, token, user, code]);

  if (!error) return <Loading label="Входим в комнату…" />;
  return (
    <View style={[styles.center, { backgroundColor: palette.paper }]}>
      <ErrorBox text={error} />
      <Button onPress={() => router.replace('/home')}>На главную</Button>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', padding: 20, gap: 14 },
});

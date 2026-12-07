import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { checkServerHealth, getApiUrl, saveCustomApiUrl, type ServerHealth } from '../lib/config';
import { useTheme } from '../store/ThemeContext';
import { Button, ErrorBox, SuccessBox, type Palette } from './Ui';

export function ServerConfigPanel({ onSaved }: { onSaved?: (url: string) => void }) {
  const { palette } = useTheme();
  const s = makeStyles(palette);
  const [url, setUrl] = useState(getApiUrl);
  const [checking, setChecking] = useState(false);
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  async function handleSave() {
    const updated = await saveCustomApiUrl(url);
    setUrl(updated);
    setSavedNotice(true);
    onSaved?.(updated);
    setTimeout(() => setSavedNotice(false), 2500);
  }

  async function handleCheck() {
    setChecking(true);
    setHealth(null);
    try {
      const updated = await saveCustomApiUrl(url);
      setUrl(updated);
      onSaved?.(updated);
      const res = await checkServerHealth(updated);
      setHealth(res);
    } finally {
      setChecking(false);
    }
  }

  return (
    <View style={s.wrap}>
      <Text style={s.hint}>
        Укажите адрес запущенного FastAPI-сервера в вашей Wi-Fi сети (например, http://192.168.1.10:8000/api):
      </Text>
      <TextInput
        value={url}
        onChangeText={(v) => {
          setUrl(v);
          setHealth(null);
        }}
        placeholder="http://192.168.1.10:8000/api"
        placeholderTextColor={palette.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={s.input}
      />
      <View style={s.row}>
        <Button compact variant="secondary" onPress={() => void handleSave()} style={{ flex: 1 }}>
          {savedNotice ? 'Сохранено ✓' : 'Сохранить'}
        </Button>
        <Button compact variant="primary" disabled={checking} onPress={() => void handleCheck()} style={{ flex: 1 }}>
          {checking ? 'Проверяем…' : 'Проверить сервер'}
        </Button>
      </View>
      {health ? (
        health.ok ? (
          <SuccessBox
            text={`Сервер доступен ✓ · БД: ${health.database ?? 'ok'} · Фильмов: ${health.movies ?? 0} (${health.catalog_source ?? 'ok'})`}
          />
        ) : (
          <ErrorBox text={health.error ?? 'Сервер недоступен'} />
        )
      ) : null}
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    wrap: { gap: 10 },
    hint: { fontSize: 13, lineHeight: 19, color: c.muted },
    input: {
      height: 50,
      borderWidth: 2,
      borderColor: c.soft,
      borderRadius: 14,
      paddingHorizontal: 14,
      fontSize: 15,
      backgroundColor: c.paper,
      color: c.ink,
    },
    row: { flexDirection: 'row', gap: 10 },
  });
}

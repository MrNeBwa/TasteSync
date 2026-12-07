import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useTheme } from '../store/ThemeContext';
import type { Palette } from './Ui';

export function extractRoomCode(data: string): string | null {
  const trimmed = data.trim();
  const match = trimmed.match(/\/join\/([A-Za-z0-9]{4,8})/i);
  if (match) return match[1].toUpperCase();
  const queryMatch = trimmed.match(/[?&](?:room|code|join)=([A-Za-z0-9]{4,8})/i);
  if (queryMatch) return queryMatch[1].toUpperCase();
  if (/^(?:MM:|TS:)?[A-Za-z0-9]{4,8}$/i.test(trimmed)) {
    return trimmed.replace(/^(?:MM:|TS:)/i, '').toUpperCase();
  }
  return null;
}

export function QrScanModal({
  visible,
  onClose,
  onScanned,
}: {
  visible: boolean;
  onClose: () => void;
  onScanned: (code: string) => void;
}) {
  const { palette } = useTheme();
  const s = makeStyles(palette);
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);

  useEffect(() => {
    if (visible) {
      setScanned(false);
      if (!permission?.granted) void requestPermission();
    }
  }, [visible, permission?.granted]);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={s.overlay}>
        <View style={s.card}>
          <Text style={s.title}>Сканировать QR-код</Text>
          <Text style={s.subtitle}>Наведите камеру на QR-код комнаты на экране друга.</Text>
          {permission?.granted ? (
            <View style={s.cameraWrap}>
              <CameraView
                style={s.camera}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={
                  scanned
                    ? undefined
                    : ({ data }) => {
                        const code = extractRoomCode(data);
                        if (!code) return;
                        setScanned(true);
                        onScanned(code);
                      }
                }
              />
              <View style={s.frame} pointerEvents="none" />
              <Text style={s.hint}>Наведите на QR-код комнаты</Text>
            </View>
          ) : (
            <View style={s.cameraWrap}>
              {permission?.canAskAgain ? (
                <Pressable style={s.permissionButton} onPress={() => void requestPermission()}>
                  <Text style={s.permissionText}>Разрешить доступ к камере</Text>
                </Pressable>
              ) : (
                <Text style={s.permissionDenied}>
                  Нет доступа к камере. Выдайте разрешение в настройках Android для TasteSync.
                </Text>
              )}
            </View>
          )}
          <Pressable style={s.close} onPress={onClose}>
            <Text style={s.closeText}>Закрыть</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,.62)', justifyContent: 'center', padding: 20 },
    card: {
      backgroundColor: c.surface,
      borderRadius: 24,
      borderWidth: 2,
      borderColor: c.border,
      padding: 18,
      gap: 12,
    },
    title: { fontSize: 22, fontWeight: '900', color: c.ink },
    subtitle: { fontSize: 14, lineHeight: 20, color: c.muted },
    cameraWrap: {
      borderRadius: 18,
      overflow: 'hidden',
      borderWidth: 2,
      borderColor: c.border,
      backgroundColor: '#000',
      minHeight: 260,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    camera: { width: '100%', height: 260 },
    frame: {
      position: 'absolute',
      width: 170,
      height: 170,
      borderRadius: 18,
      borderWidth: 3,
      borderColor: c.yellow,
    },
    hint: {
      position: 'absolute',
      bottom: 10,
      left: 0,
      right: 0,
      textAlign: 'center',
      color: '#fff',
      fontSize: 12,
      fontWeight: '800',
      textShadowColor: 'rgba(0,0,0,0.8)',
      textShadowRadius: 6,
    },
    permissionButton: { padding: 16, borderRadius: 14, backgroundColor: c.yellow, borderWidth: 2, borderColor: '#111' },
    permissionText: { color: '#111111', fontWeight: '900', textAlign: 'center' },
    permissionDenied: { color: '#ECE9E1', padding: 20, textAlign: 'center', lineHeight: 20 },
    close: {
      minHeight: 48,
      borderRadius: 14,
      borderWidth: 2,
      borderColor: '#111111',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.yellow,
    },
    closeText: { fontSize: 16, fontWeight: '900', color: c.onAccent },
  });
}

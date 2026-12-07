import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../store/ThemeContext';

export type Palette = {
  paper: string;
  surface: string;
  surfaceSoft: string;
  yellow: string;
  pink: string;
  mint: string;
  ink: string;
  muted: string;
  border: string;
  soft: string;
  onAccent: string;
  red: string;
  green: string;
  dangerBg: string;
  dangerText: string;
  successBg: string;
  successText: string;
};

export const COLORS: Palette = {
  paper: '#F5F3ED',
  surface: '#FFFFFF',
  surfaceSoft: '#EAE7DF',
  yellow: '#EFBD42',
  pink: '#E5679F',
  mint: '#8FCE6B',
  ink: '#111111',
  muted: '#66635B',
  border: '#111111',
  soft: '#D4D1C8',
  onAccent: '#111111',
  red: '#FFB9C3',
  green: '#BCEAB6',
  dangerBg: '#FFE3E7',
  dangerText: '#9B1C2E',
  successBg: '#D8F5D2',
  successText: '#145812',
};

export const DARK_COLORS: Palette = {
  paper: '#111318',
  surface: '#1A1E26',
  surfaceSoft: '#242934',
  yellow: '#EFBD42',
  pink: '#F06AA7',
  mint: '#7ED87C',
  ink: '#F2EFE8',
  muted: '#A3A098',
  border: '#343B47',
  soft: '#2C323D',
  onAccent: '#111111',
  red: '#FF8A9A',
  green: '#8CE288',
  dangerBg: '#3A1D24',
  dangerText: '#FFB8C2',
  successBg: '#17361C',
  successText: '#8EF093',
};

export function Screen({ children }: { children: React.ReactNode }) {
  const { palette } = useTheme();
  return <View style={{ flex: 1, backgroundColor: palette.paper }}>{children}</View>;
}

export function TopBar({
  title,
  left,
  right,
}: {
  title: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
}) {
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        topStyles.bar,
        {
          paddingTop: insets.top + 10,
          backgroundColor: palette.yellow,
          borderBottomColor: '#111111',
        },
      ]}
    >
      <View style={topStyles.side}>{left}</View>
      <Text style={topStyles.title} numberOfLines={1}>
        {title}
      </Text>
      <View style={[topStyles.side, topStyles.sideRight]}>{right}</View>
    </View>
  );
}

export function TopBarIconButton({
  label,
  onPress,
  accent,
}: {
  label: string;
  onPress: () => void;
  accent?: boolean;
}) {
  const { palette } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        topStyles.iconBtn,
        {
          backgroundColor: accent ? palette.pink : palette.paper,
          borderColor: '#111111',
          opacity: pressed ? 0.78 : 1,
        },
      ]}
    >
      <Text style={[topStyles.iconBtnText, { color: accent ? '#111111' : palette.ink }]}>{label}</Text>
    </Pressable>
  );
}

export function Header({ title, onPress }: { title: string; onPress?: () => void }) {
  return (
    <TopBar
      title={title}
      right={onPress ? <TopBarIconButton label="⚙" onPress={onPress} /> : undefined}
    />
  );
}

export function Button({
  children,
  onPress,
  variant = 'primary',
  disabled = false,
  compact = false,
  style,
}: {
  children: React.ReactNode;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'dark' | 'danger';
  disabled?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { palette } = useTheme();
  const bg =
    variant === 'danger'
      ? palette.dangerBg
      : variant === 'secondary'
        ? palette.surfaceSoft
        : variant === 'dark'
          ? palette.ink
          : palette.yellow;
  const textColor =
    variant === 'danger'
      ? palette.dangerText
      : variant === 'secondary'
        ? palette.ink
        : variant === 'dark'
          ? palette.paper
          : palette.onAccent;
  const borderColor = variant === 'primary' ? '#111111' : variant === 'danger' ? palette.dangerText : palette.border;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        btnStyles.button,
        compact && btnStyles.compact,
        { backgroundColor: bg, borderColor },
        disabled && btnStyles.disabled,
        pressed && !disabled && btnStyles.pressed,
        style,
      ]}
    >
      <Text style={[btnStyles.text, compact && btnStyles.compactText, { color: textColor }]}>{children}</Text>
    </Pressable>
  );
}

export function ErrorBox({ text }: { text: string }) {
  const { palette } = useTheme();
  return (
    <View style={[boxStyles.box, { backgroundColor: palette.dangerBg, borderColor: palette.dangerText }]}>
      <Text style={[boxStyles.text, { color: palette.dangerText }]}>{text}</Text>
    </View>
  );
}

export function SuccessBox({ text }: { text: string }) {
  const { palette } = useTheme();
  return (
    <View style={[boxStyles.box, { backgroundColor: palette.successBg, borderColor: palette.successText }]}>
      <Text style={[boxStyles.text, { color: palette.successText }]}>{text}</Text>
    </View>
  );
}

export function Loading({ label = 'Загружаем…' }: { label?: string }) {
  const { palette } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: palette.paper, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      <ActivityIndicator size="large" color={palette.yellow} />
      <Text style={{ color: palette.muted, fontWeight: '700', fontSize: 15 }}>{label}</Text>
    </View>
  );
}

const topStyles = StyleSheet.create({
  bar: {
    borderBottomWidth: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 8,
  },
  side: {
    width: 48,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  sideRight: {
    alignItems: 'flex-end',
  },
  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: 19,
    fontWeight: '900',
    letterSpacing: -0.4,
    color: '#111111',
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnText: {
    fontSize: 17,
    fontWeight: '900',
  },
});

const btnStyles = StyleSheet.create({
  button: {
    minHeight: 54,
    borderRadius: 16,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  compact: {
    minHeight: 44,
    borderRadius: 13,
    paddingHorizontal: 14,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    transform: [{ scale: 0.985 }],
    opacity: 0.9,
  },
  text: {
    fontSize: 16,
    fontWeight: '800',
  },
  compactText: {
    fontSize: 14,
  },
});

const boxStyles = StyleSheet.create({
  box: {
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 13,
  },
  text: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
  },
});

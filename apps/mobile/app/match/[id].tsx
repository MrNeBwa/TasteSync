import { useEffect, useRef, useState } from 'react';
import { Animated, Image, Linking, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, ErrorBox, Loading, type Palette } from '../../src/components/Ui';
import { request, type Match, type Movie, type Place, type SessionMatch } from '../../src/lib/api';
import { resolveMobileAssetUrl } from '../../src/lib/config';
import { useAuth } from '../../src/store/AuthContext';
import { useTheme } from '../../src/store/ThemeContext';

export default function MatchScreen() {
  const { id, movieId, matchId } = useLocalSearchParams<{ id: string; movieId?: string; matchId?: string }>();
  const { token } = useAuth();
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const s = makeStyles(palette);

  const [movie, setMovie] = useState<Movie | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [error, setError] = useState('');
  const [posterFailed, setPosterFailed] = useState(false);

  const enterScale = useRef(new Animated.Value(0.93)).current;
  const enterOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!movie && !place) return;
    Animated.parallel([
      Animated.spring(enterScale, { toValue: 1, friction: 7, tension: 75, useNativeDriver: true }),
      Animated.timing(enterOpacity, { toValue: 1, duration: 260, useNativeDriver: true }),
    ]).start();
  }, [movie, place]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const resolved = await request<SessionMatch | null>(`/sessions/${id}/match`, {}, token);
        if (!active) return;
        if (resolved?.kind === 'place' && resolved.place) {
          setPlace(resolved.place);
          return;
        }
        if (resolved?.kind === 'movie' && resolved.movie) {
          setMovie(resolved.movie);
          return;
        }
      } catch {
        // Fall through to legacy movie match lookup
      }

      let targetId: string | undefined = movieId;
      try {
        if (!targetId) {
          const matches = await request<Match[]>(`/sessions/${id}/matches`, {}, token);
          const match = matches.find((m) => m.id === matchId) ?? matches[matches.length - 1];
          targetId = match?.movie_id;
        }
        if (!targetId) {
          if (active) setError('Совпадение не найдено');
          return;
        }
        const found = await request<Movie>(`/movies/${targetId}`, {}, token);
        if (active) setMovie(found);
      } catch (e) {
        if (!active) return;
        setError(e instanceof Error ? e.message : 'Не удалось загрузить совпадение');
      }
    })();
    return () => {
      active = false;
    };
  }, [id, movieId, matchId, token]);

  async function shareMatch() {
    try {
      if (place) {
        const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.latitude},${place.longitude}`)}`;
        await Share.share({
          message: `Мы выбрали место в TasteSync: ${place.name}${place.address ? ` (${place.address})` : ''} — ${mapUrl}`,
        });
      } else if (movie) {
        await Share.share({
          message: `Мы выбрали фильм в TasteSync: ${movie.title}${movie.trailer_url ? ` — ${movie.trailer_url}` : ''}`,
        });
      }
    } catch {
      // Ignore share cancellation
    }
  }

  if (error) {
    return (
      <View style={s.center}>
        <ErrorBox text={error} />
        <Button onPress={() => router.replace('/home')}>На главную</Button>
      </View>
    );
  }
  if (!movie && !place) return <Loading label="Открываем ваш match…" />;

  const placePhoto = place ? resolveMobileAssetUrl(place.image_url) : null;
  const placeTags = place
    ? place.tags.length > 0
      ? place.tags
      : (place.cuisine ?? '')
          .split(';')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 4)
    : [];
  const googleMapUrl = place
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.latitude},${place.longitude}`)}`
    : null;
  const yandexMapUrl = place
    ? `https://yandex.ru/maps/?pt=${encodeURIComponent(`${place.longitude},${place.latitude}`)}&z=16&l=map`
    : null;

  return (
    <View style={s.screen}>
      {movie?.backdrop_url || movie?.poster_url ? (
        <Image source={{ uri: (movie.backdrop_url || movie.poster_url)! }} style={s.bg} blurRadius={16} />
      ) : placePhoto && !posterFailed ? (
        <Image source={{ uri: placePhoto }} style={s.bg} blurRadius={18} />
      ) : null}
      <View style={s.overlay} />

      <ScrollView
        style={s.scroll}
        contentContainerStyle={[
          s.scrollContent,
          { paddingTop: insets.top + 16, paddingBottom: Math.max(insets.bottom, 24) + 22 },
        ]}
      >
        <View style={s.celebrateHeader}>
          <View style={s.ribbon}>
            <Text style={s.ribbonText}>★ 100% MATCH · ВСЕ ЗА</Text>
          </View>
          <Text style={s.heroTitle}>{place ? 'Решено! Идём сюда.' : 'Решено! Смотрим это.'}</Text>
          <Text style={s.heroSub}>
            {place ? 'Все участники выбрали одно место.' : 'Вся компания сошлась на одном фильме.'}
          </Text>
        </View>

        <Animated.View style={[s.card, { opacity: enterOpacity, transform: [{ scale: enterScale }] }]}>
          {movie ? (
            <>
              <View style={s.mediaWrap}>
                {movie.poster_url && !posterFailed ? (
                  <Image
                    source={{ uri: movie.poster_url }}
                    style={s.poster}
                    resizeMode="cover"
                    onError={() => setPosterFailed(true)}
                  />
                ) : (
                  <View style={[s.poster, s.posterFallback]}>
                    <Text style={{ fontSize: 42 }}>🎬</Text>
                    <Text style={s.posterFallbackText}>{movie.title}</Text>
                  </View>
                )}
                <View style={s.floatRow}>
                  <Text style={s.floatAccent}>🎬 ВЫБОР ВЕЧЕРА</Text>
                  {movie.vote_average ? <Text style={s.floatDark}>★ {movie.vote_average.toFixed(1)}</Text> : null}
                </View>
              </View>

              <Text style={s.movieTitle}>{movie.title}</Text>
              {movie.genres.length > 0 && (
                <View style={s.tagRow}>
                  {movie.genres.slice(0, 4).map((g, idx) => (
                    <Text key={g.id} style={[s.tag, idx === 0 && s.tagPrimary]}>
                      {g.name}
                    </Text>
                  ))}
                </View>
              )}

              <View style={s.factsRow}>
                <View style={s.factTile}>
                  <Text style={s.factLabel}>ГОД</Text>
                  <Text style={s.factVal}>{movie.release_date?.slice(0, 4) ?? '—'}</Text>
                </View>
                <View style={s.factTile}>
                  <Text style={s.factLabel}>РЕЙТИНГ</Text>
                  <Text style={s.factVal}>{movie.vote_average ? `★ ${movie.vote_average.toFixed(1)}` : '—'}</Text>
                </View>
                <View style={s.factTile}>
                  <Text style={s.factLabel}>ОЦЕНОК</Text>
                  <Text style={s.factVal}>{movie.vote_count ? movie.vote_count.toLocaleString('ru-RU') : '—'}</Text>
                </View>
              </View>

              <Text style={s.copy}>{movie.overview ?? 'Все участники выбрали этот фильм. Приятного просмотра!'}</Text>

              {movie.trailer_url ? (
                <Button onPress={() => void Linking.openURL(movie.trailer_url!)}>▶ Смотреть трейлер ↗</Button>
              ) : null}
            </>
          ) : place ? (
            <>
              <View style={s.mediaWrap}>
                {placePhoto && !posterFailed ? (
                  <Image
                    source={{ uri: placePhoto }}
                    style={s.placeBanner}
                    resizeMode="cover"
                    onError={() => setPosterFailed(true)}
                  />
                ) : (
                  <View style={[s.placeBanner, s.posterFallback]}>
                    <Text style={{ fontSize: 48 }}>{place.category === 'RESTAURANT' ? '🍽' : '🎭'}</Text>
                    <Text style={s.posterFallbackText}>{place.name}</Text>
                  </View>
                )}
                <View style={s.floatRow}>
                  <Text style={s.floatAccent}>
                    {place.category === 'RESTAURANT' ? '🍽 РЕСТОРАН / КАФЕ' : '🎭 РАЗВЛЕЧЕНИЯ'}
                  </Text>
                  {place.rating ? <Text style={s.floatDark}>★ {place.rating.toFixed(1)}</Text> : null}
                </View>
              </View>

              <Text style={s.movieTitle}>{place.name}</Text>
              {placeTags.length > 0 && (
                <View style={s.tagRow}>
                  {placeTags.map((t, idx) => (
                    <Text key={t} style={[s.tag, idx === 0 && s.tagPrimary]}>
                      {t}
                    </Text>
                  ))}
                </View>
              )}

              <View style={s.factsStack}>
                <View style={s.factTileWide}>
                  <Text style={s.factLabel}>АДРЕС</Text>
                  <Text style={s.factVal}>{place.address || 'Точка на карте OpenStreetMap'}</Text>
                </View>
                {place.opening_hours ? (
                  <View style={s.factTileWide}>
                    <Text style={s.factLabel}>ЧАСЫ РАБОТЫ</Text>
                    <Text style={s.factVal}>{place.opening_hours}</Text>
                  </View>
                ) : null}
                {place.phone ? (
                  <Pressable style={s.factTileWide} onPress={() => void Linking.openURL(`tel:${place.phone}`)}>
                    <Text style={s.factLabel}>ТЕЛЕФОН (НАЖМИТЕ ДЛЯ ЗВОНКА)</Text>
                    <Text style={s.factVal}>{place.phone}</Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={s.mapRow}>
                {googleMapUrl ? (
                  <Button compact onPress={() => void Linking.openURL(googleMapUrl)} style={{ flex: 1 }}>
                    Google Карты →
                  </Button>
                ) : null}
                {yandexMapUrl ? (
                  <Button compact variant="dark" onPress={() => void Linking.openURL(yandexMapUrl)} style={{ flex: 1 }}>
                    Яндекс Карты ↗
                  </Button>
                ) : null}
              </View>
              {place.website ? (
                <Button compact variant="secondary" onPress={() => void Linking.openURL(place.website!)}>
                  Открыть сайт ↗
                </Button>
              ) : null}
            </>
          ) : null}

          <View style={s.bottomActions}>
            <Button variant="secondary" onPress={() => void shareMatch()}>
              Поделиться выбором ↗
            </Button>
            <Button variant="dark" onPress={() => router.replace('/home')}>
              ← На главную
            </Button>
          </View>
        </Animated.View>
      </ScrollView>
    </View>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: '#101218' },
    center: { flex: 1, backgroundColor: c.paper, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 14 },
    bg: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%', opacity: 0.45 },
    overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(14,16,22,0.78)' },
    scroll: { flex: 1 },
    scrollContent: { flexGrow: 1, paddingHorizontal: 16, gap: 14 },
    celebrateHeader: { alignItems: 'flex-start', gap: 8, paddingHorizontal: 4 },
    ribbon: {
      backgroundColor: c.yellow,
      borderWidth: 2,
      borderColor: '#111111',
      borderRadius: 999,
      paddingHorizontal: 13,
      paddingVertical: 6,
    },
    ribbonText: { fontSize: 11, letterSpacing: 1.3, fontWeight: '900', color: '#111111' },
    heroTitle: { fontSize: 34, fontWeight: '900', letterSpacing: -1.3, color: '#F5F3ED' },
    heroSub: { fontSize: 14, color: '#C2BEB4', fontWeight: '600' },
    card: {
      backgroundColor: c.surface,
      borderWidth: 2,
      borderColor: c.border,
      borderRadius: 28,
      padding: 18,
      gap: 13,
    },
    mediaWrap: { position: 'relative', borderRadius: 20, overflow: 'hidden', borderWidth: 2, borderColor: c.border },
    poster: { width: '100%', aspectRatio: 2 / 3 },
    placeBanner: { width: '100%', aspectRatio: 16 / 10 },
    posterFallback: { backgroundColor: c.pink, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 10 },
    posterFallbackText: { fontSize: 26, fontWeight: '900', color: '#111111', textAlign: 'center' },
    floatRow: {
      position: 'absolute',
      top: 12,
      left: 12,
      right: 12,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
    },
    floatAccent: {
      backgroundColor: c.yellow,
      color: '#111111',
      borderWidth: 1.5,
      borderColor: '#111111',
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
      fontSize: 10,
      fontWeight: '900',
      overflow: 'hidden',
    },
    floatDark: {
      backgroundColor: 'rgba(17,17,17,0.78)',
      color: '#FFFFFF',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.4)',
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 5,
      fontSize: 11,
      fontWeight: '900',
      overflow: 'hidden',
    },
    movieTitle: { fontSize: 26, fontWeight: '900', letterSpacing: -0.7, color: c.ink },
    tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    tag: {
      fontSize: 12,
      fontWeight: '800',
      color: c.ink,
      backgroundColor: c.surfaceSoft,
      borderWidth: 1.5,
      borderColor: c.border,
      borderRadius: 999,
      paddingHorizontal: 11,
      paddingVertical: 4,
      overflow: 'hidden',
    },
    tagPrimary: {
      backgroundColor: c.yellow,
      color: '#111111',
      borderColor: '#111111',
    },
    factsRow: { flexDirection: 'row', gap: 8 },
    factsStack: { gap: 8 },
    factTile: {
      flex: 1,
      backgroundColor: c.paper,
      borderWidth: 1.5,
      borderColor: c.border,
      borderRadius: 14,
      padding: 11,
      gap: 3,
    },
    factTileWide: {
      backgroundColor: c.paper,
      borderWidth: 1.5,
      borderColor: c.border,
      borderRadius: 14,
      padding: 12,
      gap: 3,
    },
    factLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 1.1, color: c.muted },
    factVal: { fontSize: 14, fontWeight: '800', color: c.ink, lineHeight: 20 },
    copy: { fontSize: 15, color: c.muted, lineHeight: 22 },
    mapRow: { flexDirection: 'row', gap: 10 },
    bottomActions: { gap: 10, marginTop: 4 },
  });
}

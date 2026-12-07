import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Image,
  Linking,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { Button, ErrorBox, Loading } from '../../src/components/Ui';
import {
  isDuplicateVoteError,
  request,
  youtubeEmbed,
  type Match,
  type Movie,
  type Place,
  type Room,
  type SearchMode,
  type Session,
  type SessionMatch,
} from '../../src/lib/api';
import { getSavedLocation, getWsUrl, resolveMobileAssetUrl } from '../../src/lib/config';
import { useAuth } from '../../src/store/AuthContext';

const SWIPE_THRESHOLD = 95;
const SWIPE_UP_THRESHOLD = -85;
const SCREEN_WIDTH = Dimensions.get('window').width;

const PLACE_PALETTES = [
  ['#2A1E2E', '#E5679F'],
  ['#242014', '#EFBD42'],
  ['#162621', '#65C47C'],
  ['#1D2234', '#6E9CFF'],
  ['#2F1D1B', '#F0835A'],
];

function placePalette(id: string): [string, string] {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return PLACE_PALETTES[Math.abs(hash) % PLACE_PALETTES.length] as [string, string];
}

export default function SessionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { token } = useAuth();
  const insets = useSafeAreaInsets();

  const [roomId, setRoomId] = useState<string | null>(null);
  const [mode, setMode] = useState<SearchMode>('movies');
  const [movies, setMovies] = useState<Movie[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [voting, setVoting] = useState(false);
  const [finished, setFinished] = useState(false);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const matched = useRef(false);

  const pan = useRef(new Animated.ValueXY()).current;

  async function load(targetMode?: SearchMode) {
    setLoading(true);
    setError('');
    setTrailerOpen(false);
    setImgFailed(false);
    try {
      let resolvedMode = targetMode ?? mode;
      if (!targetMode) {
        const currentSession = await request<Session>(`/sessions/${id}`, {}, token);
        setRoomId(currentSession.room_id);
        const room = await request<Room>(`/rooms/${currentSession.room_id}`, {}, token);
        resolvedMode = room.task ?? 'movies';
        setMode(resolvedMode);
      }
      if (resolvedMode === 'movies') {
        const items = await request<Movie[]>(`/sessions/${id}/movies?limit=8&exploration_ratio=0.25`, {}, token);
        setMovies(items);
        setPlaces([]);
      } else {
        const loc = getSavedLocation();
        const cat = resolvedMode === 'restaurants' ? 'RESTAURANT' : 'ENTERTAINMENT';
        const items = await request<Place[]>(
          `/sessions/${id}/places?category=${cat}&lat=${loc.latitude}&lon=${loc.longitude}&limit=20`,
          {},
          token,
        );
        setPlaces(items);
        setMovies([]);
      }
      setIndex(0);
      pan.setValue({ x: 0, y: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить подборку');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [id]);

  // Reset per-card states whenever current card changes
  const movie = movies[index];
  const place = places[index];
  const item = mode === 'movies' ? movie : place;
  const totalCount = mode === 'movies' ? movies.length : places.length;

  useEffect(() => {
    setTrailerOpen(false);
    setImgFailed(false);
    pan.setValue({ x: 0, y: 0 });
  }, [item?.id]);

  // Realtime WebSocket listener for instant match sync across web & mobile
  useEffect(() => {
    if (!roomId || !token) return;
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(`${getWsUrl()}/ws/rooms/${roomId}?token=${encodeURIComponent(token)}`);
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.type === 'MATCH_FOUND' && !matched.current) {
            matched.current = true;
            const movieParam = m.payload?.movie_id ? `?movieId=${m.payload.movie_id}` : '';
            router.replace(`/match/${id}${movieParam}`);
          }
          if (m.type === 'SESSION_FINISHED') {
            setFinished(true);
          }
        } catch {
          // Ignore malformed WS frames
        }
      };
      ws.onclose = () => {
        if (!closed) reconnectTimer = setTimeout(connect, 3500);
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [roomId, id, token]);

  // Polling backstop in case WS dropped during the match moment
  useEffect(() => {
    let active = true;
    const timer = setInterval(async () => {
      if (matched.current) return;
      try {
        const session = await request<Session>(`/sessions/${id}`, {}, token);
        if (!active) return;
        if (session.status === 'FINISHED') {
          clearInterval(timer);
          setFinished(true);
          return;
        }
        if (session.status === 'MATCHED' && !matched.current) {
          const resolved = await request<SessionMatch | null>(`/sessions/${id}/match`, {}, token);
          if (!active || !resolved) return;
          matched.current = true;
          clearInterval(timer);
          router.replace(`/match/${id}`);
        }
      } catch {
        // Ignore transient network errors during polling
      }
    }, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id, token]);

  async function vote(value: 'LIKE' | 'DISLIKE' | 'SKIP') {
    if (!item || voting) return;
    setVoting(true);
    setError('');
    try {
      if (mode === 'movies' && movie) {
        const result = await request<{ matched: boolean; match: Match | null }>(
          `/sessions/${id}/votes`,
          {
            method: 'POST',
            body: JSON.stringify({ movie_id: movie.id, value }),
          },
          token,
        );
        if (result.matched) {
          matched.current = true;
          router.replace(`/match/${id}?movieId=${movie.id}`);
          return;
        }
      } else if (place) {
        const result = await request<{ matched: boolean }>(
          `/sessions/${id}/votes`,
          {
            method: 'POST',
            body: JSON.stringify({
              place_id: place.id,
              category: mode === 'restaurants' ? 'RESTAURANT' : 'ENTERTAINMENT',
              value,
            }),
          },
          token,
        );
        if (result.matched) {
          matched.current = true;
          router.replace(`/match/${id}`);
          return;
        }
      }
      if (index + 1 < totalCount) setIndex((i) => i + 1);
      else await load(mode);
    } catch (e) {
      if (isDuplicateVoteError(e)) {
        // Already voted for this item (e.g. from another device); advance cleanly
        if (index + 1 < totalCount) setIndex((i) => i + 1);
        else await load(mode);
      } else {
        setError(e instanceof Error ? e.message : 'Не удалось сохранить выбор');
        Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: true }).start();
      }
    } finally {
      setVoting(false);
    }
  }

  const voteRef = useRef(vote);
  voteRef.current = vote;
  const trailerOpenRef = useRef(trailerOpen);
  trailerOpenRef.current = trailerOpen;
  const votingRef = useRef(voting);
  votingRef.current = voting;

  function triggerAnimatedVote(value: 'LIKE' | 'DISLIKE' | 'SKIP') {
    if (votingRef.current) return;
    const toValue =
      value === 'LIKE'
        ? { x: SCREEN_WIDTH * 1.15, y: 0 }
        : value === 'DISLIKE'
          ? { x: -SCREEN_WIDTH * 1.15, y: 0 }
          : { x: 0, y: -320 };
    Animated.timing(pan, { toValue, duration: 180, useNativeDriver: true }).start(() => {
      void voteRef.current(value);
    });
  }

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          !trailerOpenRef.current &&
          !votingRef.current &&
          (Math.abs(gesture.dx) > 14 || gesture.dy < -20),
        onPanResponderMove: (_, gesture) => {
          pan.setValue({ x: gesture.dx, y: Math.min(gesture.dy, 40) });
        },
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dx > SWIPE_THRESHOLD) {
            triggerAnimatedVote('LIKE');
          } else if (gesture.dx < -SWIPE_THRESHOLD) {
            triggerAnimatedVote('DISLIKE');
          } else if (gesture.dy < SWIPE_UP_THRESHOLD && Math.abs(gesture.dx) < 80) {
            triggerAnimatedVote('SKIP');
          } else {
            Animated.spring(pan, {
              toValue: { x: 0, y: 0 },
              friction: 6,
              useNativeDriver: true,
            }).start();
          }
        },
      }),
    [],
  );

  if (finished) {
    return (
      <View style={styles.done}>
        <Text style={styles.kicker}>SESSION FINISHED</Text>
        <Text style={styles.doneTitle}>Сессия завершена.</Text>
        <Text style={styles.doneCopy}>Все участники закончили выбор. Можно начать новую комнату.</Text>
        <Button onPress={() => router.replace('/home')}>На главную</Button>
      </View>
    );
  }

  if (!item || loading) {
    if (loading && !error) return <Loading label={mode === 'movies' ? 'Подбираем фильмы…' : 'Ищем места рядом…'} />;
    const message = error || (totalCount === 0 ? 'Подборка закончилась.' : '');
    return (
      <View style={[styles.center, { paddingTop: insets.top + 20 }]}>
        <ErrorBox text={message} />
        <Button onPress={() => void load(mode)} style={{ width: '100%' }}>
          Обновить подборку
        </Button>
        <Button variant="secondary" onPress={() => router.replace('/home')} style={{ width: '100%' }}>
          На главную
        </Button>
      </View>
    );
  }

  const embed = movie ? youtubeEmbed(movie.trailer_url) : null;
  const movieStill = movie ? movie.backdrop_url || movie.poster_url : null;
  const placePhoto = place ? resolveMobileAssetUrl(place.image_url) : null;
  const placeTags = place
    ? place.tags.length > 0
      ? place.tags
      : (place.cuisine ?? '')
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 4)
    : [];
  const [placeBg, placeAccent] = place ? placePalette(place.id) : ['#242014', '#EFBD42'];
  const progressPct = Math.min(100, ((index + 1) / Math.max(totalCount, 1)) * 100);

  const rotate = pan.x.interpolate({
    inputRange: [-SCREEN_WIDTH, 0, SCREEN_WIDTH],
    outputRange: ['-10deg', '0deg', '10deg'],
  });
  const likeOpacity = pan.x.interpolate({ inputRange: [20, 95], outputRange: [0, 1], extrapolate: 'clamp' });
  const nopeOpacity = pan.x.interpolate({ inputRange: [-95, -20], outputRange: [1, 0], extrapolate: 'clamp' });
  const skipOpacity = pan.y.interpolate({ inputRange: [-85, -25], outputRange: [1, 0], extrapolate: 'clamp' });

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 12 }]}>
      <View style={styles.topBar}>
        <Text style={styles.kicker}>
          {mode === 'movies' ? '🎬 ФИЛЬМЫ' : mode === 'restaurants' ? '🍽 РЕСТОРАНЫ' : '🎭 ДОСУГ'} · {index + 1}/{totalCount}
        </Text>
        <Pressable onPress={() => router.replace('/home')} style={styles.leavePill}>
          <Text style={styles.leaveLink}>выйти</Text>
        </Pressable>
      </View>

      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
      </View>

      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.cardContainer,
          { transform: [{ translateX: pan.x }, { translateY: pan.y }, { rotate }] },
        ]}
      >
        <View style={styles.mediaBox}>
          {mode === 'movies' && movie ? (
            trailerOpen && embed ? (
              <>
                <WebView
                  source={{ uri: embed, headers: { Referer: 'https://tastesync.app' } }}
                  allowsInlineMediaPlayback
                  mediaPlaybackRequiresUserAction={false}
                  allowsFullscreenVideo
                  javaScriptEnabled
                  domStorageEnabled
                  style={styles.mediaFill}
                />
                <Pressable style={styles.mediaBadgeBtn} onPress={() => setTrailerOpen(false)}>
                  <Text style={styles.mediaBadgeText}>✕ Постер</Text>
                </Pressable>
              </>
            ) : movieStill && !imgFailed ? (
              <>
                <Image source={{ uri: movieStill }} style={styles.mediaFill} onError={() => setImgFailed(true)} />
                {embed ? (
                  <Pressable style={styles.playPill} onPress={() => setTrailerOpen(true)}>
                    <Text style={styles.playPillText}>▶ Смотреть трейлер</Text>
                  </Pressable>
                ) : null}
              </>
            ) : (
              <View style={[styles.mediaFallback, { backgroundColor: '#1E1B16' }]}>
                <Text style={styles.fallbackEmoji}>🎬</Text>
                <Text style={styles.fallbackTitle}>{movie.title}</Text>
                {embed ? (
                  <Pressable style={styles.playPillInline} onPress={() => setTrailerOpen(true)}>
                    <Text style={styles.playPillInlineText}>▶ Смотреть трейлер</Text>
                  </Pressable>
                ) : null}
              </View>
            )
          ) : place ? (
            placePhoto && !imgFailed ? (
              <Image source={{ uri: placePhoto }} style={styles.mediaFill} onError={() => setImgFailed(true)} />
            ) : (
              <View style={[styles.mediaFallback, { backgroundColor: placeBg }]}>
                <View style={[styles.placeAvatarBadge, { backgroundColor: placeAccent }]}>
                  <Text style={styles.placeEmoji}>{place.category === 'RESTAURANT' ? '🍽' : '🎭'}</Text>
                </View>
                <Text style={styles.fallbackTitle} numberOfLines={2}>
                  {place.name}
                </Text>
                <Text style={styles.fallbackSub}>{place.city ?? getSavedLocation().city}</Text>
              </View>
            )
          ) : null}

          <Animated.View style={[styles.stamp, styles.stampLike, { opacity: likeOpacity }]} pointerEvents="none">
            <Text style={[styles.stampText, { color: '#7FE28A' }]}>LIKE ♥</Text>
          </Animated.View>
          <Animated.View style={[styles.stamp, styles.stampNope, { opacity: nopeOpacity }]} pointerEvents="none">
            <Text style={[styles.stampText, { color: '#FF6B7A' }]}>NOPE ✕</Text>
          </Animated.View>
          <Animated.View style={[styles.stamp, styles.stampSkip, { opacity: skipOpacity }]} pointerEvents="none">
            <Text style={[styles.stampText, { color: '#EFBD42' }]}>SKIP ↗</Text>
          </Animated.View>
        </View>

        <ScrollView style={styles.detailsScroll} contentContainerStyle={styles.detailsContent}>
          {mode === 'movies' && movie ? (
            <View style={styles.details}>
              <Text style={styles.title}>{movie.title}</Text>
              <Text style={styles.rating}>
                {movie.release_date?.slice(0, 4) ?? '—'} · ★ {movie.vote_average ? movie.vote_average.toFixed(1) : '—'} / 10
              </Text>
              {movie.genres.length > 0 && (
                <View style={styles.tagRow}>
                  {movie.genres.slice(0, 4).map((g) => (
                    <Text key={g.id} style={styles.tag}>
                      {g.name}
                    </Text>
                  ))}
                </View>
              )}
              {movie.overview ? <Text style={styles.overview}>{movie.overview}</Text> : null}
              {movie.trailer_url ? (
                <Pressable style={styles.linkBtn} onPress={() => void Linking.openURL(movie.trailer_url!)}>
                  <Text style={styles.linkBtnText}>Открыть трейлер в YouTube ↗</Text>
                </Pressable>
              ) : null}
            </View>
          ) : place ? (
            <View style={styles.details}>
              <Text style={styles.title}>{place.name}</Text>
              <Text style={styles.rating}>
                {[place.rating ? `★ ${place.rating.toFixed(1)}` : null, place.price_level, place.city ?? getSavedLocation().city]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {placeTags.length > 0 && (
                <View style={styles.tagRow}>
                  {placeTags.slice(0, 4).map((t) => (
                    <Text key={t} style={styles.tag}>
                      {t}
                    </Text>
                  ))}
                </View>
              )}
              <Text style={styles.overview}>{place.address || 'Адрес доступен на карте OpenStreetMap'}</Text>
              {place.opening_hours ? <Text style={styles.metaLine}>🕒 {place.opening_hours}</Text> : null}
              {place.phone ? <Text style={styles.metaLine}>📞 {place.phone}</Text> : null}
              <Pressable
                style={styles.linkBtn}
                onPress={() =>
                  void Linking.openURL(
                    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.latitude},${place.longitude}`)}`,
                  )
                }
              >
                <Text style={styles.linkBtnText}>Открыть на карте ↗</Text>
              </Pressable>
            </View>
          ) : null}

          {error ? <ErrorBox text={error} /> : null}
          <Text style={styles.swipeHint}>Свайпните карточку: ← Нет · ↑ Пропуск · → Нравится</Text>
        </ScrollView>
      </Animated.View>

      <View style={[styles.actionBar, { paddingBottom: Math.max(insets.bottom, 14) }]}>
        <Pressable
          style={({ pressed }) => [styles.voteBtn, styles.voteNo, pressed && styles.votePressed]}
          disabled={voting}
          onPress={() => triggerAnimatedVote('DISLIKE')}
        >
          <Text style={styles.voteSymbol}>✕</Text>
          <Text style={styles.voteLabel}>Нет</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.voteBtn, styles.voteSkip, pressed && styles.votePressed]}
          disabled={voting}
          onPress={() => triggerAnimatedVote('SKIP')}
        >
          <Text style={styles.voteSymbol}>↗</Text>
          <Text style={styles.voteLabel}>Пропуск</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.voteBtn, styles.voteYes, pressed && styles.votePressed]}
          disabled={voting}
          onPress={() => triggerAnimatedVote('LIKE')}
        >
          <Text style={styles.voteSymbol}>♥</Text>
          <Text style={styles.voteLabel}>Нравится</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0E1014' },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingBottom: 10,
  },
  kicker: { color: '#EFBD42', fontSize: 12, letterSpacing: 1.4, fontWeight: '900' },
  leavePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#1E222B',
    borderWidth: 1,
    borderColor: '#343A46',
  },
  leaveLink: { color: '#D6D2C9', fontSize: 12, fontWeight: '800' },
  progressTrack: { height: 4, backgroundColor: '#232730', marginHorizontal: 18, borderRadius: 999, overflow: 'hidden', marginBottom: 12 },
  progressFill: { height: '100%', backgroundColor: '#EFBD42' },
  cardContainer: {
    flex: 1,
    marginHorizontal: 14,
    marginBottom: 10,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: '#2B303C',
    backgroundColor: '#161920',
    overflow: 'hidden',
  },
  mediaBox: { width: '100%', aspectRatio: 16 / 10, backgroundColor: '#0B0C0E', position: 'relative' },
  mediaFill: { width: '100%', height: '100%', resizeMode: 'cover' },
  mediaFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 10 },
  placeAvatarBadge: { width: 72, height: 72, borderRadius: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#111' },
  placeEmoji: { fontSize: 34 },
  fallbackEmoji: { fontSize: 42 },
  fallbackTitle: { color: '#F5F3ED', fontSize: 22, fontWeight: '900', textAlign: 'center' },
  fallbackSub: { color: '#B9B5AC', fontSize: 13, fontWeight: '700' },
  playPill: {
    position: 'absolute',
    bottom: 12,
    right: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: 'rgba(17,17,17,0.84)',
    borderWidth: 1.5,
    borderColor: '#EFBD42',
  },
  playPillInline: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: '#EFBD42',
    borderWidth: 2,
    borderColor: '#111',
    marginTop: 4,
  },
  playPillText: { color: '#F5F3ED', fontSize: 13, fontWeight: '900' },
  playPillInlineText: { color: '#111111', fontSize: 13, fontWeight: '900' },
  mediaBadgeBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.75)',
    borderWidth: 1,
    borderColor: '#fff',
  },
  mediaBadgeText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  stamp: {
    position: 'absolute',
    top: 16,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderWidth: 3,
    borderRadius: 12,
    backgroundColor: 'rgba(14,16,20,0.78)',
  },
  stampLike: { left: 16, borderColor: '#7FE28A' },
  stampNope: { right: 16, borderColor: '#FF6B7A' },
  stampSkip: { alignSelf: 'center', left: '34%', borderColor: '#EFBD42' },
  stampText: { fontSize: 18, fontWeight: '900', letterSpacing: 1.5 },
  detailsScroll: { flex: 1 },
  detailsContent: { padding: 18, gap: 10, paddingBottom: 24 },
  details: { gap: 8 },
  title: { fontSize: 26, fontWeight: '900', letterSpacing: -0.7, color: '#F5F3ED' },
  rating: { fontSize: 14, color: '#EFBD42', fontWeight: '800' },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  tag: {
    fontSize: 11,
    fontWeight: '900',
    color: '#111111',
    backgroundColor: '#EFBD42',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  overview: { fontSize: 15, lineHeight: 22, color: '#C5C1B8', marginTop: 4 },
  metaLine: { fontSize: 13, color: '#9D9990', fontWeight: '600' },
  linkBtn: {
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#252A34',
    borderWidth: 1,
    borderColor: '#3A4150',
  },
  linkBtnText: { color: '#EFBD42', fontWeight: '800', fontSize: 13 },
  swipeHint: { fontSize: 11, color: '#707480', textAlign: 'center', marginTop: 8, fontWeight: '700' },
  actionBar: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 8,
    backgroundColor: '#0E1014',
  },
  voteBtn: {
    flex: 1,
    height: 64,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  voteNo: { backgroundColor: '#FFB9C3' },
  voteSkip: { backgroundColor: '#DAD7CE' },
  voteYes: { backgroundColor: '#BCEAB6' },
  votePressed: { transform: [{ scale: 0.96 }], opacity: 0.9 },
  voteSymbol: { fontSize: 22, fontWeight: '900', color: '#111111' },
  voteLabel: { fontSize: 11, fontWeight: '900', color: '#111111' },
  center: { flex: 1, backgroundColor: '#0E1014', alignItems: 'center', justifyContent: 'center', padding: 20, gap: 14 },
  done: { flex: 1, backgroundColor: '#111318', padding: 24, justifyContent: 'center', gap: 14 },
  doneTitle: { fontSize: 38, fontWeight: '900', letterSpacing: -1.4, color: '#F5F3ED' },
  doneCopy: { fontSize: 16, color: '#A3A098', lineHeight: 23 },
});

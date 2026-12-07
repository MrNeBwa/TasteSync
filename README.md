# TasteSync

**TasteSync** — кроссплатформенное приложение (Web + Android APK + FastAPI) для быстрого совместного выбора, **что посмотреть, где поесть или куда сходить** с друзьями или партнёром.

Вместо бесконечных споров и листания каталогов участники заходят в общую комнату по коду, ссылке или QR-коду, выбирают категорию и оценивают карточки (`Нравится` / `Пропустить` / `Не нравится`). Как только все участники лайкнули один и тот же вариант — на всех экранах мгновенно открывается общий **Match**.

---

## Возможности

- **Три категории выбора:**
  - **Фильмы** — каталог из TMDB (с встроенным офлайн-каталогом из 40 фильмов на случай отсутствия токена или блокировки TMDB), трейлеры YouTube, жанры, рейтинги и режим **exploration 25%** (часть выдачи специально выходит за пределы привычных жанров).
  - **Кафе и рестораны** — реальные заведения рядом с вами на базе OpenStreetMap / Overpass, фото через OSM / Wikimedia Commons / Google Places (опционально) и детерминированные обложки.
  - **Развлечения и досуг** — парки, кинотеатры, бары, музеи, квесты и другие места по выбранному городу или геолокации.
- **Realtime-комнаты (WebSocket + polling-страховка):**
  - Вход по 6-значному коду, ссылке `/join/CODE` или QR-коду (веб и мобилка генерируют QR, мобильное приложение сканирует его камерой).
  - Смена категории прямо в лобби, статусы готовности участников, живой индикатор `LIVE`.
- **Веб-версия (React + Vite):**
  - Светлая и тёмная темы с сохранением выбора, адаптивный интерфейс, горячие клавиши (`1` / `←` Нет, `2` / `↑` Пропуск, `3` / `→` Нравится), переключение между трейлером и постером, шаринг ссылок и результатов.
- **Мобильное приложение Android (Expo / React Native APK):**
  - Свайп-карточки (влево — Нет, вверх — Пропуск, вправо — Нравится) и тактильные кнопки голосования.
  - Сканер QR-кодов, deep links (`tastesync://join/CODE`), настройка адреса локального API прямо в приложении с живой кнопкой **«Проверить сервер»** (`/health`).
  - Авторизация с сохранением сессии при временной потере Wi-Fi, защита от зависания запросов по таймауту.
- **Контроль возраста (18+)** — при первом входе указывается дата рождения; фильмы 18+ автоматически скрываются для несовершеннолетних участников комнаты.
- **История комнат и совпадений** — отображает недавние комнаты, совпавшие фильмы и заведения с возможностью вернуться в комнату одним нажатием.

---

## Архитектура проекта

```text
TasteSync/
├── apps/
│   ├── api/        # Backend: FastAPI, SQLAlchemy 2 (async), PostgreSQL, Redis, Alembic, WebSocket
│   ├── web/        # Web: React 19, TypeScript, Vite (same-origin proxy /api и /ws)
│   └── mobile/     # Mobile: Expo SDK 53, React Native 0.79, Expo Router, сборка Android APK
├── infra/          # docker-compose.yml (PostgreSQL 16 + Redis 7)
├── scripts/        # Скрипты запуска и проверки (start.sh, verify-networking.sh и др.)
├── docs/           # Архитектурные заметки и PRD
└── tastesync.apk   # Готовый подписанный Android APK (генерируется локально, в git не коммитится)
```

---

## Быстрый старт (локальный запуск)

### Требования

- **Docker** и **Docker Compose** (для PostgreSQL и Redis)
- **Python 3.12+** и **[uv](https://docs.astral.sh/uv/)** (для backend API)
- **Node.js 20+** и **pnpm 10+** (`corepack enable`)

### Вариант 1: одной командой

```bash
pnpm start
# или напрямую:
./scripts/start.sh
```

Скрипт поднимет PostgreSQL и Redis в Docker, дождётся готовности БД и применит миграции Alembic, запустит FastAPI и веб-интерфейс (если стандартные порты `8000`/`5173` заняты, автоматически выберет свободные и свяжет Vite-прокси с нужным портом API; при необходимости порты можно задать вручную через `API_PORT=... WEB_PORT=... ./scripts/start.sh`), а также выведет локальный IP для подключения мобильного APK.

### Вариант 2: пошагово в разных терминалах

```bash
# 1. Инфраструктура (PostgreSQL :5432, Redis :6379)
docker compose -f infra/docker-compose.yml up -d

# 2. Backend API
cd apps/api
cp .env.example .env   # при необходимости добавьте TMDB_API_TOKEN / GOOGLE_PLACES_API_KEY
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

# 3. Web-приложение (в новом терминале из корня репозитория)
pnpm install
pnpm dev:web
```

После запуска доступны:
- Веб-приложение: `http://localhost:5173` (и по локальному IP вида `http://192.168.x.x:5173`)
- Swagger / OpenAPI: `http://localhost:8000/docs`
- Healthcheck: `http://localhost:8000/health` (или `http://localhost:8000/api/health`)

---

## Настройка окружения (`apps/api/.env`)

Скопируйте `apps/api/.env.example` в `apps/api/.env`. Базовая конфигурация работает «из коробки» с `infra/docker-compose.yml`.

| Переменная | Обязательна | Описание |
| --- | --- | --- |
| `DATABASE_URL` | Нет | Строка подключения PostgreSQL (`postgresql+asyncpg://...`) |
| `REDIS_URL` | Нет | Адрес Redis (`redis://localhost:6379/0`) |
| `JWT_SECRET_KEY` | Для prod | Секрет подписи JWT-токенов |
| `TMDB_API_TOKEN` | Нет | Read Access Token из TMDB для реального каталога и постеров |
| `GOOGLE_PLACES_API_KEY` | Нет | Ключ Google Places API (New) для фотографий заведений |

### Каталог фильмов (TMDB + офлайн-фолбэк)

При первом запуске API автоматически наполняет таблицу `movies`:
- Если задан `TMDB_API_TOKEN` и доступен `api.themoviedb.org` — загружаются популярные фильмы с постерами, жанрами и трейлерами.
- Если токена нет или сеть блокирует TMDB — автоматически загружается встроенный офлайн-каталог из **40 фильмов** с рабочими YouTube-трейлерами.

Состояние каталога видно в `GET /health`:
```json
{"status":"ok","database":"ok","redis":"ok","catalog":"ok","catalog_source":"bundled","movies":40}
```
Когда TMDB станет доступен, обновите каталог запросом `POST /api/movies/sync-popular?pages=3` (он заменит встроенные записи реальными данными TMDB).

### Фотографии заведений

Для кафе и развлечений источники фото пробуются по порядку:
1. Тег `image` из OpenStreetMap;
2. Поиск в **Wikimedia Commons** (бесплатно, без ключа);
3. **Google Places API (New)** (если задан `GOOGLE_PLACES_API_KEY` — фото проксируется через `/api/places/{id}/photo`, ключ не попадает на клиент);
4. Генерация собственной обложки (`/api/places/{id}/cover.svg` в вебе и нативный цветной бейдж в мобильном приложении).

---

## Мобильное приложение и Android APK

### Подключение телефона к локальному API

1. Убедитесь, что компьютер и смартфон находятся в **одной Wi-Fi сети**.
2. Запустите backend на всех интерфейсах (`--host 0.0.0.0 --port 8000`) и откройте порт `8000` в локальном файрволе (если включён).
3. Узнайте локальный IP компьютера:
   ```bash
   hostname -I | awk '{print $1}'
   ```
4. Установите `tastesync.apk` на Android-устройство.
5. На экране входа (кнопка **«⚙ Сервер API»**) или в **Профиле → Сервер API** укажите:
   ```text
   http://<IP-компьютера>:8000/api
   ```
   и нажмите **«Проверить сервер»** — приложение выполнит запрос `/health` и сразу покажет статус подключения и количество фильмов в базе.

### Сборка подписанного Android APK из исходников

Нативный каталог `apps/mobile/android` не хранится в git и генерируется командой `prebuild:android` из `apps/mobile/app.json`. Подробная инструкция по установке Android SDK и ключа подписи находится в [apps/mobile/README.md](apps/mobile/README.md).

```bash
# Одноразово: сгенерировать upload keystore (если ещё не создан)
pnpm --filter @movie-match/mobile keystore

# Генерация Android-проекта + настройка release-подписи и cleartext LAN-трафика
pnpm --filter @movie-match/mobile prebuild:android

# Сборка подписанного release APK -> tastesync.apk в корне репозитория
pnpm --filter @movie-match/mobile apk:release
```

Проверить подпись собранного APK:
```bash
$ANDROID_HOME/build-tools/35.0.0/apksigner verify --print-certs tastesync.apk
```

---

## Сетевая архитектура (Web)

В режиме разработки веб-клиент ходит на API и WebSocket через same-origin Vite-прокси:
- REST: `/api/...` → `http://127.0.0.1:8000/api/...`
- WebSocket: `/ws/...` → `ws://127.0.0.1:8000/ws/...`

Благодаря этому браузер никогда не делает кросс-доменных запросов на `:8000`, и веб-интерфейс работает без проблем CORS с любого адреса (`localhost`, `127.0.0.1`, `192.168.x.x`, `10.x.x.x`).

---

## Тестирование и проверки

```bash
# Проверка типов (Web + Mobile)
pnpm typecheck

# Юнит-тесты Web (Vitest)
pnpm test

# Production-сборка Web
pnpm --filter @movie-match/web build

# Тесты Backend (pytest)
cd apps/api && uv run pytest -q

# Комплексная проверка (typecheck + web tests + networking check)
pnpm verify
```

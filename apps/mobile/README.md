# TasteSync Mobile (Android APK & Expo)

Мобильный клиент TasteSync на **Expo SDK 53 + React Native 0.79 + Expo Router**.

## Требования

- Node.js 20+
- pnpm 10+
- JDK 21 (или 17) — Gradle 8.x поддерживает до JDK 21 (скрипт `build-release-apk.sh` сам выбирает JDK 21/17, если системная Java новее)
- Android SDK (достаточно `cmdline-tools`, без Android Studio)

## Подключение к локальному API

Физический смартфон не видит `127.0.0.1` вашего компьютера. Запустите backend на `0.0.0.0:8000`:

```bash
cd apps/api
uv run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Адрес API можно задать двумя способами:
1. **Прямо в установленном APK** (рекомендуется) — на экране входа (`⚙ Сервер API`) или в `Профиль → Сервер API`, указав `http://<LAN-IP>:8000/api` и нажав **«Проверить сервер»**.
2. **На этапе сборки / dev-запуска** через переменные окружения:
   ```env
   EXPO_PUBLIC_API_URL=http://192.168.x.x:8000/api
   ```

Для Android-эмулятора используйте `http://10.0.2.2:8000/api`.

## Запуск в режиме разработки

```bash
pnpm install
pnpm dev:mobile
```

## Сборка Android APK

Нативный каталог `apps/mobile/android/` находится в `.gitignore` и полностью пересоздаётся командой `expo prebuild` из `app.json`. Все настройки Android вносятся в `app.json` и `scripts/configure-android-release.js`, а не вручную в `android/`.

### Одноразовая установка Android SDK (Linux)

```bash
mkdir -p ~/Android/Sdk/cmdline-tools && cd /tmp
curl -sSLO https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q commandlinetools-linux-*.zip -d ~/Android/Sdk/cmdline-tools
mv ~/Android/Sdk/cmdline-tools/cmdline-tools ~/Android/Sdk/cmdline-tools/latest

export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$PATH:$ANDROID_HOME/cmdline-tools/latest/bin"
yes | sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0"
```

NDK и CMake устанавливаются автоматически при первом запуске `apk:release`.

### Ключ подписи (одноразово)

```bash
pnpm --filter @movie-match/mobile keystore
```

Команда создаст `apps/mobile/.secrets/upload.keystore` и `apps/mobile/.secrets/keystore.properties` (оба файла в `.gitignore`).

### Сборка подписанного Release APK

```bash
pnpm --filter @movie-match/mobile prebuild:android
pnpm --filter @movie-match/mobile apk:release
```

Готовый APK сохраняется в:
- `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`
- `tastesync.apk` в корне репозитория

Проверка подписи:
```bash
$ANDROID_HOME/build-tools/35.0.0/apksigner verify --print-certs tastesync.apk
```

Для быстрой отладочной сборки:
```bash
pnpm --filter @movie-match/mobile apk:debug
```

## Особенности сборки

- `scripts/configure-android-release.js` запускается после каждого `prebuild:android`:
  - всегда добавляет `android:usesCleartextTraffic="true"` в `AndroidManifest.xml`, чтобы APK мог подключаться к локальному HTTP/WS серверу по Wi-Fi;
  - подключает release-подпись из переменных окружения `MM_UPLOAD_*` или из `apps/mobile/.secrets/keystore.properties`.
- `expo-constants` закреплён за версией SDK 53 в `package.json`, чтобы избежать конфликтов Gradle.
- `.npmrc` в корне репозитория настраивает `public-hoist-pattern` для корректного autolinking Expo-модулей в pnpm.

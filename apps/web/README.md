# TasteSync Web

Веб-клиент TasteSync на React 19 + TypeScript + Vite.

## Сетевая работа в dev-режиме

В режиме разработки все запросы идут на тот же origin через встроенный Vite-прокси (`vite.config.ts`):

- `/api/*` → `http://127.0.0.1:8000/api/*`
- `/ws/*` → `ws://127.0.0.1:8000/ws/*`

Это позволяет открывать веб-интерфейс с `localhost`, `127.0.0.1` или любого LAN IP (`192.168.x.x`, `10.x.x.x`) без настройки CORS.

Если backend запущен на другом порту, задайте `VITE_API_PORT`. В production можно явно указать `VITE_API_URL` и `VITE_WS_URL`.

## Команды

```bash
pnpm --filter @movie-match/web dev
pnpm --filter @movie-match/web typecheck
pnpm --filter @movie-match/web test
pnpm --filter @movie-match/web build
```

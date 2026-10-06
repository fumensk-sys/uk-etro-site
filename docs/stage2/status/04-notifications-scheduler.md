# Чат 4 — Уведомления и планировщик

Обновлено: 2026-10-06 (облачная сессия, продолжение работы `session_01RAVj5bfeRozU3b3aUKfEqm`)

## Сделано
- Работа предшественника восстановлена из переписки (37 операций Write/Edit/Bash воспроизведены без ошибок) и запушена в `claude/stage2-04-notifications` (`4edfb3b`, `966f374`) поверх PR #1.
- `lib/notifications/events.ts` — перечень событий ТЗ 3.3.2 с полезной нагрузкой, включая приёмку работ (ТЗ 3.2.5, `request.completed` с `acceptance` из контракта 1.1); шаблоны, правила, ссылки на объекты.
- `notify()` (`lib/notifications/index.ts`): получатели по ролям, лента, каналы, идемпотентность «событие + объект + срок».
- Очередь `EmailOutbox`: повторы с отсрочкой, лимиты, разрешённый отправитель, журнал ошибок; `not-configured` → «пропущено»; `sendMailSafe` сохранён как обёртка.
- Планировщик `lib/scheduler/*`: cron по Новосибирску, `registerJob()`, аренда ведущего экземпляра в БД (blue/green), `ScheduledJobRun` с повтором слота, запуск из `instrumentation.ts`.
- Лента: `GET /api/notifications`, `GET /api/notifications/unread-count`, `POST /api/notifications/read` за флагом `UKETRO_FEATURE_NOTIFICATIONS` (добавлен в ветке до PR-2 техлида), маршруты в поверхности.
- Миграция `20261006132230_notifications_core` — только добавление таблиц и столбцов.
- Лента `/dashboard/notifications` и колокольчик `components/notifications/notification-bell.tsx` на реальных данных (`0bd60b2`); при выключенном флаге — заглушка Этапа 1.
- Unit-тесты: notify(), очередь писем, планировщик, API ленты (38 новых, `35198e6`). Найдена и исправлена ошибка: тайм-аут задачи записывался как SUCCEEDED (`a57ead6`).
- Админка правил `/admin/notification-rules` (`f13b319`).
- Сквозной тест SMTP (письма из очереди в локальный приёмник) и раздел о Mailpit в `docs/SMTP-ACTIVATION.md` (`2881c11`).
- Web Push (`372c882`): `PushSubscription` (миграция `notifications_push`), задача `notifications.push`, `/api/push/*`, `public/sw-push.js`, подписка в ленте, отвязка при выходе и блокировке, `docs/PUSH-GUIDE.md`.
- Проверки: typecheck, lint, `npm test` 358/358, `npm run build`.

## В работе
- Н3: напоминание за 2 часа и при назначении, эскалация непринятия, просрочка → руководитель, рабочее время.

## PR
- #9 «feat(notifications): события, notify(), очередь писем, планировщик и лента» — черновик, `main` влит.

## Блокеры
- Нет.

## Нужно от чата 3
- Если у PWA сотрудника свой service worker: подключить `importScripts("/sw-push.js")` вместо отдельной регистрации, иначе два worker-а на одной области конфликтуют.

## Нужно от чата 1
- PR-3: после появления `audit()` подключу его к правкам правил уведомлений.
- В PR-2 — флаг `notifications` / `UKETRO_FEATURE_NOTIFICATIONS` в `lib/capabilities.ts` (в моей ветке добавлен временно, при слиянии возьму вашу версию).

## История
### 2026-10-06
- Предшественник: события, notify(), очередь, планировщик, начата лента. Контейнер потерян до пуша; работа восстановлена новой сессией.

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
- Проверки: typecheck, lint, `npm test` 297/297.

## В работе
- Интерфейс ленты на реальных данных (`app/dashboard/notifications`, `components/notifications/*`).
- Unit-тесты notify(), очереди и планировщика; черновик PR в `main`.

## PR
- Черновик PR — после тестов модуля (цель стаба интерфейса 10.10).

## Блокеры
- Нет.

## Нужно от чата 1
- В PR-2 — флаг `notifications` / `UKETRO_FEATURE_NOTIFICATIONS` в `lib/capabilities.ts` (в моей ветке добавлен временно, при слиянии возьму вашу версию).

## История
### 2026-10-06
- Предшественник: события, notify(), очередь, планировщик, начата лента. Контейнер потерян до пуша; работа восстановлена новой сессией.

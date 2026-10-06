# Чат 4 — Уведомления и планировщик

Обновлено: 2026-10-06, работа остановлена по указанию пользователя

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
- Ревью QA по PR #9: при выключенном флаге почта Этапа 1 идёт прежней прямой отправкой, `notify()` ничего не пишет (`3d1c3db`); порядок развёртывания в PR и `docs/SMTP-ACTIVATION.md`; тесты сценариев 4 и 5 по критериям ТЗ 5.1 (`faa13dd`, `29cb207`).
- Н3, контроль сроков (`aaee033`): напоминание за 2 часа и сразу при назначении, просрочка руководителю, эскалация непринятия по рабочему времени, параметры `NOTIFY_*`, `docs/NOTIFICATIONS.md`; сценарий 4 покрыт тестами полностью.
- Исправлен lint на CI (`aa86f67`).
- После слияния #3 (`a5b0deb`, `f46822d`): `main` влит, миграция пересоздана поверх `main` одной `20261006161959_notifications_core`, маршруты в `lib/surface/modules/notifications.ts`, `audit()` на правках правил, руководитель подразделения из справочника платформы.
- Тест совместимости с доменными событиями платформы (контракт 1.4, PR #10): все 15 событий заявки и `request.completed` с `acceptance` принимаются `notify()` без преобразования (`2eb08d9`).
- Проверки: typecheck, lint (0 ошибок), `npm test` 424/424, `npm run build`; CI на `2eb08d9` зелёный.

## Где остановился
- Ветка `claude/stage2-04-notifications` = `2eb08d9`, всё закоммичено и запушено, незакоммиченных изменений нет.
- PR #9 — черновик, CI зелёный, `main` (#1, #3) влит, замечания QA отработаны; ждёт решения пользователя (перевод в «готов к ревью» и слияние).

## Что дальше (для следующей сессии чата 4)
1. После слияния PR #10: влить `main`, в `instrumentation.ts` подключить `setDomainEventHandler(notify)` из `lib/events/publish.ts` (контракт 1.4), тест на подключение.
2. Эскалация непринятия на данных: в `lib/notifications/deadlines/prisma-source.ts` брать `assignedAt` и признак принятия из `RequestEvent` (assign/accept) и статусов ASSIGNED/ACCEPTED; логика и тест уже есть (`planner.ts`, `tests/scenario-04-deadlines.test.ts`).
3. Service worker с чатом 3: после подтверждения схемы `importScripts('/sw-push.js')` в `public/sw.js` убрать отдельную регистрацию в `components/notifications/push-settings.tsx` и подписываться через `navigator.serviceWorker.ready`.
4. Н6: события «публикация документа» и «период показаний» с чатом 5; страница ленты для DEPT_HEAD и CONTRACT_OFFICER (сейчас `/dashboard/notifications` — только TENANT по правилам Этапа 1, API уже открыт всем ролям).
5. Перед слиянием #9: проверить интерфейс на 360 px, планшете, десктопе; локально `npm run prisma:check-drift` (в этой сессии не запускался, проверяет CI).

## Блокеры
- Нет.

## Нужно от чата 3
- Подтвердить схему: один `public/sw.js` на `/` с `importScripts('/sw-push.js')`, версии поднимаем вместе; в каком PR это появится.

## Нужно от пользователя
- Слить PR #10; решить по PR #9 (перевод в «готов к ревью», слияние).
- Для production: ключи VAPID и `UKETRO_SCHEDULER=inprocess` (`docs/PUSH-GUIDE.md`, `docs/SMTP-ACTIVATION.md`) — при включении модуля.

## Нужно от чата 1
- PR-3: время последнего назначения и признак принятия (`RequestEvent` assign/accept) — для эскалации непринятия.

## История
### 2026-10-06
- Предшественник: события, notify(), очередь, планировщик, начата лента. Контейнер потерян до пуша; работа восстановлена новой сессией.

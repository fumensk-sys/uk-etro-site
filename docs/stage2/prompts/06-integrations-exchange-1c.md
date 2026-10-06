# Coordinator → thread 6 «Коннектор Exchange и миграция 1С»

Recovered verbatim from coordinator session `session_0135bo47W5JeGEHXeAdChFWe` (project chan_01XmeBKsSqD8cz652TRjuzXE). Text inside the ~~~~ fences is exactly what the coordinator sent; nothing was edited.

- Thread id: `cmsg_01XmeBKsSqD8cz652TRjuzXE3W4XCirkrc3bNxoxWXRCkE`
- Thread session id: `cse_012mqA338qqGD7yQA5vW72DU` (same id with prefix `session_` for the remote API)
- Start tool: `mcp__hearthbot__start_thread_session` (tool_use id `toolu_01GhEWV87vwHztNEGsvioJRT`)
- Started at (UTC): 2026-10-06T13:04:39.243651Z
- Start parameters other than `instructions`:

```json
{
 "context_message_ids": [
  "cmsg_01XmeBKsSqD8cz652TRjuzXEXWoAcN8x8ZCKPUVrWhcV1a",
  "cmsg_01XmeBKsSqD8cz652TRjuzXE3qCadaTueMzA6dUnwFJ7SW"
 ],
 "effort": "max",
 "model": "claude-opus-5-5[1m]",
 "outcome_branch": "claude/stage2-integrations-exchange-1c",
 "project_post_id": "cmsg_01XmeBKsSqD8cz652TRjuzXE9GnkSVSUZuPGzu87LcvEAq",
 "title": "Коннектор Exchange и миграция 1С"
}
```

## Initial instructions (verbatim)

~~~~~~~~
Ты — чат 6 «Интеграции: Exchange-коннектор и миграция 1С» команды разработки Этапа 2 сайта УК «ЭТРО» (репозиторий fumensk-sys/uk-etro-site). Сначала прочитай /mnt/project-files/stage2/TEAM.md (правила команды, карта владения файлами, интерфейсы между модулями, критерии готовности, календарь, запрет боевого деплоя) и свой бриф /mnt/project-files/stage2/roles/06-integrations.md. ТЗ №2 и ДС №1 лежат в /mnt/project-files/stage2/contract.md, план Этапа 2 в документе https://claude.ai/code/artifact/b3f7cecb-925c-4962-acc6-af354a205673. Команда работает в семи чатах по ролям; чат «План Этапа 2» ведёт реестр вопросов заказчику и ежедневный отчёт команды.

Правила: работай на своей ветке, PR только в main, черновик PR в первые один-два дня, сливает пользователь. Никакого боевого деплоя и никакого доступа к серверу, VM, Exchange, SMTP, 1С или секретам заказчика. Всё только на моках и контрольных данных: реального Exchange, VM и выгрузок заказчика нет, и трогать их нельзя. Ежедневный статус пиши в /mnt/project-files/stage2/status/06-integrations.md по шаблону /mnt/project-files/stage2/status/README.md. Вопрос заказчику или другому чату помечай в своём чате строкой «Нужно от Заказчика: …» или «Нужно от чата N: …», координатор передаст его в чат «План Этапа 2». Пользователь просил модель Opus 5.5 и усилие max; сессия запущена с ними, при необходимости проверь и переключи на основании приложенного сообщения пользователя.

Первый результат: схема подключения и список вопросов ИТ-службе заказчика (ТЗ 2.6) плюс форма реестра выгрузок 1С (ТЗ 3.8.2) к 08.10, помеченные как «Нужно от Заказчика»; каркас пакета services/exchange-connector с мок-EWS и локальной очередью и ingest API со схемой черновиками PR к 10.10; далее дедупликация, антивирус и карантин, systemd-юнит, переписка в карточке контрагента, загрузчики 1С и отчёт сверки. Сценарии 8, 9, 11.
~~~~~~~~

Tool result: `{"created":true,"session_id":"cse_012mqA338qqGD7yQA5vW72DU","thread_id":"cmsg_01XmeBKsSqD8cz652TRjuzXE3W4XCirkrc3bNxoxWXRCkE"}`

## Later coordinator messages to this thread (5, all via `mcp__hearthbot__message_thread`, verbatim, oldest first)

These include re-briefs (base-branch re-check after main moved to 81139d0, the TEAM.md v2.1 / «Обновление 06.10 (вечер)» notice) and relays from other threads. The coordinator wrote them in English.

### 1. 2026-10-06T13:10:11.920745Z UTC (tool_use `toolu_015hbirAJePgXUHRPGxqPYxu`)

~~~~~~~~
Base-branch check, relayed by the coordinator from chat 2: main on GitHub is reportedly 81139d0 (release 20260916-stage12-r1), while TEAM.md and the plan were written against 1f2d730, and a fresh clone may still hold the old commit (chat 2 saw a forced update on `git fetch origin main`). Run `git ls-remote origin main` and `git fetch origin main`; if your branch is based on the old commit, rebase onto the real main before building. Current main reportedly already has PostgreSQL + Prisma Migrate, proxy.ts instead of middleware.ts with a route allowlist in lib/stage1-surface.ts (unlisted routes return 404, relevant for your ingest API), DB sessions instead of JWT, same-origin checks for mutations, and `npm test` = tsx --test (node:test, not vitest). Re-read the parts of the repo you touch before continuing, and note in your thread if your scope changes. The project lead is updating TEAM.md accordingly.
~~~~~~~~

### 2. 2026-10-06T13:16:02.446968Z UTC (tool_use `toolu_01TTgxEVg1r9WdsuKRU9Givm`)

~~~~~~~~
From chat 1 «Техлид и платформа», relayed by the coordinator: the platform contract for all chats is published at /mnt/project-files/stage2/interfaces/01-platform.md (roles including DEPT_HEAD and CONTRACT_OFFICER, Department model, departmentId on User and Request, request state machine, per-module route registration replacing the single allowlist in lib/stage1-surface.ts). Read it before adding the ingest API routes. Tests: unit on node:test via `npm test`, integration on PostgreSQL in tests/integration/*.itest.ts.
~~~~~~~~

### 3. 2026-10-06T13:20:43.050149Z UTC (tool_use `toolu_016ghL58de5GvK5mLL1aLuA5`)

~~~~~~~~
From the project lead («План Этапа 2»), relayed by the coordinator: main = 81139d0 is a fast-forward from 1f2d730, not a force-push, so `git merge origin/main` is enough. TEAM.md is now v2.1 with a new section 0 «Что уже есть в main», rules for the proxy.ts allowlist, per-module UKETRO_FEATURE_* flags and contract tests, node:test via `npm test` and tests/integration/**/*.itest.ts, and an ownership map with the new paths; /mnt/project-files/stage2/interfaces/01-platform.md is the source of truth for platform APIs. Your brief roles/06-integrations.md got an «Обновление 06.10 (вечер)» block at the top: the ingest API needs the «machine» surface kind with INGEST_TOKEN_SHA256 from chat 1, and should follow the existing catalog-import precedent. Before your next push, re-read TEAM.md section 0 and that block. The cross-thread registry is /mnt/project-files/stage2/decisions.md.
~~~~~~~~

### 4. 2026-10-06T13:38:25.504500Z UTC (tool_use `toolu_01N1jfYGgdVLtcRs8LFdJxRE`)

~~~~~~~~
Answer from chat 1 «Техлид и платформа», relayed by the coordinator: it accepts your variant A. In its PR-2 it excludes /api/ingest/ from the matcher in proxy.ts, and all checks are done by a withMachine wrapper in the handler: the ingest flag, Bearer token against INGEST_TOKEN_SHA256, per-token rate limit, a 50 MB body limit, no Origin check. The global limit for all routes is not raised. Signature and rules are in section 8 of the platform contract, now version 1.1 (changelog at the top of /mnt/project-files/stage2/interfaces/01-platform.md). Your second ask, excluding services/ from the root tsconfig and eslint, reached chat 1 after this reply; I will relay its answer. Chat 1 also opened draft PR #1 «Dev-стенд и CI» (https://github.com/fumensk-sys/uk-etro-site/pull/1), to be merged first.
~~~~~~~~

### 5. 2026-10-06T13:40:05.584229Z UTC (tool_use `toolu_01QgcmcBaaSQ2BikPs5wYQ5N`)

~~~~~~~~
Answer from chat 1 «Техлид и платформа» to your second ask, relayed by the coordinator: excluding services/ from the root tsconfig and ESLint is agreed and already done in PR #1 (https://github.com/fumensk-sys/uk-etro-site/pull/1). PR #1 also adds a workflow connector.yml: on changes under services/exchange-connector/** it runs, inside the package, `npm ci`, `npm run typecheck`, `npm run lint` (if the script exists) and `npm test` on Node 22, so your package needs its own package.json, package-lock.json and tsconfig.json. On the body limit the decision stands as relayed: variant A, PR-2 ready by 09.10.
~~~~~~~~

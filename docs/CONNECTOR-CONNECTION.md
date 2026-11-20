# Схема подключения LAN-шлюза (коннектора Exchange) — УК «ЭТРО»

ТЗ № 2, п. 2.5–2.7, 3.3.6, 3.6. Основание — обследование 20.11.2026 (`scripts/lan-tools/audit-exchange-pmg.ps1`,
отчёт хранится у Заказчика). Документ входит в протокол настройки (п. 1.3). Секретов не содержит.

## 1. Схема

```
 Интернет                                   │  LAN УК (192.168.10.0/24)
                                            │
  uketro.ru (внешний сервер)                │   VM «LAN-шлюз» (Linux, systemd: exchange-connector)
  ┌───────────────────────────┐   HTTPS 443 │   ┌─────────────────────────────────────────────────┐
  │ Nginx → Next.js            │◀────────────┼───│ исходящие запросы, подпись HMAC-SHA256 + nonce   │
  │  /api/ingest/v1/*          │  (только     │   │ очередь SQLite, карантин, ClamAV                 │
  │  /api/connector/v1/*       │   исходящие) │   └──────┬───────────────────────┬──────────────────┘
  │ IP allowlist 81.1.247.226  │             │          │ EWS HTTPS 443 (NTLM)  │ SMTP 587 STARTTLS+NTLM
  └───────────────────────────┘             │          ▼                       ▼     резерв: SMTP 26
                                            │   Exchange srv-mail.uk.local      PMG 192.168.10.5 (8.0.3)
   Входящих соединений в LAN нет            │   (192.168.10.4)                  MX mail.uketro.ru → Exchange
```

- Платформа **никогда** не подключается в LAN: все запросы инициирует шлюз (Zero Inbound, п. 2.5).
- Наружу шлюз выходит с внешнего адреса офиса **81.1.247.226** — он же в SPF `uketro.ru` и в `CONNECTOR_ALLOWED_IPS` платформы.

## 2. Фактические параметры (обследование 20.11.2026)

| Параметр | Значение |
|---|---|
| Сервер Exchange | `SRV-MAIL` (`srv-mail.uk.local`, 192.168.10.4): **Microsoft Exchange Server 2019 Standard, 15.2 (Build 221.12)**, ExSetup `15.02.0221.012` — выпуск RTM без накопительных обновлений |
| EWS | `https://srv-mail.uk.local/EWS/Exchange.asmx`, TLS 1.2, схемы **Negotiate / NTLM** (Basic отключён); в SOAP — `RequestServerVersion Exchange2013_SP1` |
| Сертификат Exchange | самоподписанный `CN=mail.uketro.ru`, действует до **16.08.2029** |
| SAN | mail.uketro.ru, srv-mail.uk.local, srv-mail, mail.uk.local, mail, uk.local, uketro.ru, AutoDiscover.uk.local, AutoDiscover.uketro.ru |
| Отпечаток SHA-256 (закрепление) | `52E28E0D7A98EDC3219659C9E927BB4AD12E391D697F7AF2A0AF5BA6A0EE198A` |
| Отпечаток SHA-1 (справочно, не для закрепления) | `F82C5F03834273BD54089C85A2D26F64DECB3AA3` |
| SMTP Exchange | 25 (STARTTLS, AUTH NTLM), **587 (STARTTLS, AUTH GSSAPI NTLM)**, 2525; лимит 100 МБ |
| PMG | 8.0.3, `192.168.10.5`: SMTP 25/26 без STARTTLS, `maxsize=52428800` (**50 МБ**), антивирус и блокировка исполняемых файлов включены; веб 8006 |
| DNS | MX 10 `mail.uketro.ru` (81.1.247.226); SPF `v=spf1 a mx ip4:81.1.247.226 ~all`; DMARC нет; `autodiscover.uketro.ru` не резолвится |
| Исходящий HTTPS из LAN | `https://uketro.ru/api/health/live` → 200 |

**Выполняет ИТ-служба при развёртывании VM коннектора** (учётная запись Organization Management):
1. Проверка существующих правил транспорта; создание служебного ящика-копии и правила копирования (BlindCopyTo, без перенаправления — п. 3.6.1).
2. FullAccess для `svc-connector` на служебный ящик и Send As для `noreply@uketro.ru`. В первой проверке EWS был указан шаблон адреса — отсюда `ErrorNonExistentMailbox`; аутентификация NTLM при этом прошла (HTTP 200).

## 2а. Exchange 2019 RTM: запрет входящего доступа из Интернета

**Прямой вход из Интернета на Exchange (`SRV-MAIL`, 15.2.221.12) запрещён.** Публикация OWA, ECP, EWS,
Autodiscover, MAPI, ActiveSync, RPC и удалённого PowerShell наружу (проброс порта, обратный прокси, VPN-доступ для
внешних систем) не допускается. Платформа и любые внешние сервисы с Exchange напрямую не соединяются; единственный канал —
**исходящий** HTTPS от VM коннектора к `uketro.ru`. Внешняя почта идёт только через PMG (MX `mail.uketro.ru`, порт 25).

Основание:
- сборка 15.2.221.12 — Exchange 2019 **RTM** без CU и обновлений безопасности: для неё опубликованы критические уязвимости
  удалённого выполнения кода без аутентификации (ProxyLogon CVE-2021-26855/27065, ProxyShell CVE-2021-34473/34523/31207,
  ProxyNotShell CVE-2022-41040/41082 и последующие);
- Exchange 2016/2019 вне поддержки Microsoft с 14.10.2025.

Проверка 20.11.2026 (изнутри LAN, через внешний адрес): на `mail.uketro.ru:443` отвечает nginx, пути `/owa`, `/ecp`, `/EWS`,
`/autodiscover`, `/mapi`, `/Microsoft-Server-ActiveSync`, `/rpc`, `/PowerShell` — 404: веб-службы Exchange наружу **не опубликованы**.
Порт 25 — PMG. Рекомендуется повторить проверку с внешнего адреса и зафиксировать в протоколе.

Рекомендация ИТ-службе (вне объёма ТЗ, на риске Заказчика): план обновления до Exchange 2019 CU14/CU15 с последними SU
или перехода на Exchange Server Subscription Edition; до обновления — держать Exchange только во внутренней сети,
ограничить доступ к 443/EWS с VM коннектора и рабочих станций (межсетевой экран), включить Extended Protection после обновления.
Коннектор работает с текущей сборкой (EWS, NTLMv2, закрепление сертификата) и не требует её публикации.

## 3. Решения

| Вопрос | Решение | Почему |
|---|---|---|
| Аутентификация EWS | NTLMv2 + привязка канала (EPA) + MIC | Basic на EWS выключен; работает и при включённой Extended Protection |
| Доверие сертификату | `caFile` = PEM этого сертификата **и** закрепление SHA-256 | Проверка цепочки не отключается; подмена сертификата с тем же CN отклоняется |
| Имя сервера | `srv-mail.uk.local` (есть в SAN) | По IP проверка имени не проходит |
| Лимит вложений | 45 МБ на файл (`maxAttachmentBytes`), письмо ≤ 50 МБ | Ограничение PMG 50 МБ |
| Отправка уведомлений | `EMAIL_TRANSPORT=connector_relay`: шлюз → Exchange 587 (STARTTLS + NTLM), резерв PMG 26 | Сайт вне LAN не хранит пароли AD; письма уходят с 81.1.247.226 и проходят SPF |
| Разрешённый отправитель | `noreply@uketro.ru` (и на платформе `SMTP_FROM`, и в `relay.allowedSenders` шлюза) | Платформа не может подменить «От» (п. 3.3.6) |

## 4. Установка на VM (кратко; полностью — `services/exchange-connector/README.md`)

1. Учётная запись `UK\svc-connector`: без прав администратора; FullAccess только к служебному ящику; право отправки как `noreply@uketro.ru` (Send As) на 587.
2. Сертификат Exchange для `caFile` — получить и **сверить отпечаток вне канала**:
   ```bash
   openssl s_client -connect srv-mail.uk.local:443 -servername srv-mail.uk.local </dev/null 2>/dev/null \
     | openssl x509 > /etc/exchange-connector/exchange-mail-uketro-ru.pem
   openssl x509 -in /etc/exchange-connector/exchange-mail-uketro-ru.pem -noout -fingerprint -sha256
   # ожидается SHA256 Fingerprint=52:E2:8E:0D:7A:98:ED:C3:21:96:59:C9:E9:27:BB:4A:D1:2E:39:1D:69:7F:7A:F2:A0:AF:5B:A6:A0:EE:19:8A
   ```
   При несовпадении — остановиться: это не тот сервер.
3. Секреты (права `0600`, владелец root, через `LoadCredential`): `platform-token`, `platform-hmac-key`, `ews-password`, `smtp-password` в `/etc/exchange-connector/credentials/`.
4. Конфигурация — `deploy/config.example.json` (уже содержит адреса и отпечаток), затем
   `exchange-connector check-config --config /etc/exchange-connector/config.json` — сверяет `caFile` с закреплением.
5. PMG: разрешить релей с IP VM на порт 26 (`mynetworks`) — только если нужен резервный маршрут.
6. На платформе: `CONNECTOR_HMAC_KEYS=uketro-lan-gw-01:<тот же секрет>`, `CONNECTOR_ALLOWED_IPS=81.1.247.226`,
   `UKETRO_FEATURE_INGEST=true`, `EMAIL_TRANSPORT=connector_relay`, `SMTP_FROM="УК ЭТРО <noreply@uketro.ru>"`.

## 5. Ротация и смена сертификата

- Новый сертификат Exchange: добавить второй отпечаток (`EXCHANGE_TLS_PIN_SHA256="старый,новый"`) и PEM в `caFile` до замены, убрать старый после.
- HMAC-ключ: на платформе временно два ключа (`id1:старый,id2:новый`), на шлюзе сменить `hmacKeyId`/файл, затем убрать старый.
- Срок сертификата Exchange — 16.08.2029: напоминание администратору за 60 дней (в протокол).

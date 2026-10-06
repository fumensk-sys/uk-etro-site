# Коннектор Exchange

Служба на выделенной VM в локальной сети Заказчика (ТЗ 2.5–2.7, 3.6). Читает служебный ящик Exchange по EWS, ставит письма в локальную очередь, проверяет вложения антивирусом и передаёт письма на платформу по исходящему HTTPS. Устройство обмена и контракт API — `docs/CONNECTOR.md` в корне репозитория, примеры запросов — `docs/ingest-api/`.

Состояние каркаса: обмен с моком EWS и платформой, очередь, повторы и сверка, heartbeat, CLI и systemd-юнит. Пока нет NTLM (только Basic), каталога обмена (п. 3.6.2) и отдельного IMAP-варианта. С реальным Exchange служба не запускалась и до обследования (п. 2.6) и утверждения политики хранения (п. 3.6.9) не запускается.

## Требования к VM

- Ubuntu 24.04 LTS или Debian 12, 2 vCPU, 4 ГБ ОЗУ, 20 ГБ под систему и 50 ГБ под очередь и карантин (уточняется после обследования).
- Node.js 22.5 или новее (очередь использует встроенный `node:sqlite`; при старте Node пишет предупреждение ExperimentalWarning, это ожидаемо).
- Антивирус с консольной проверкой: ClamAV (`clamdscan` и `clamd`) или антивирус Заказчика через обёртку с кодами выхода 0 — чисто, 1 — заражено, иное — ошибка. Базы ClamAV из России обновляются через зеркало.
- Сеть: исходящий HTTPS 443 к платформе, HTTPS к Exchange (EWS), входящий только SSH для администрирования.
- Учётная запись Exchange с правом FullAccess только на служебный ящик. Права администратора домена не нужны.

## Установка

```bash
sudo useradd --system --home /opt/exchange-connector --shell /usr/sbin/nologin exchange-connector
sudo mkdir -p /opt/exchange-connector /etc/exchange-connector/credentials
# Сборка на машине разработчика: npm ci && npm run build; на VM копируются dist/, package.json, package-lock.json
cd /opt/exchange-connector && sudo npm ci --omit=dev --no-audit --no-fund
sudo cp deploy/config.example.json /etc/exchange-connector/config.json      # заполнить адреса и ящик
sudo install -m 0600 /dev/null /etc/exchange-connector/credentials/platform-token
sudo install -m 0600 /dev/null /etc/exchange-connector/credentials/ews-password
# Токен и пароль записать в эти файлы редактором; в историю команд и в журнал они попадать не должны.
sudo cp deploy/exchange-connector.service /etc/systemd/system/
sudo systemctl daemon-reload
```

На платформу передаётся только sha256 токена (`INGEST_TOKEN_SHA256`): `sudo sha256sum /etc/exchange-connector/credentials/platform-token` (без перевода строки в конце файла).

Проверка перед запуском:

```bash
sudo -u exchange-connector CREDENTIALS_DIRECTORY=/etc/exchange-connector/credentials \
  node /opt/exchange-connector/dist/cli.js check-config --config /etc/exchange-connector/config.json
```

## Эксплуатация

| Действие | Команда |
|---|---|
| Запуск и автозапуск | `sudo systemctl enable --now exchange-connector` |
| Остановка | `sudo systemctl stop exchange-connector` (служба отправляет на платформу состояние `STOPPING`) |
| Журнал | `journalctl -u exchange-connector -f` (JSON-строки без содержимого писем и секретов) |
| Состояние очереди | `node dist/cli.js status --config /etc/exchange-connector/config.json` |
| Открытые ошибки | `node dist/cli.js errors --config …` |
| Повторить ошибочные | `node dist/cli.js retry --config …`, затем служба подхватит их сама |

Команды `status`, `errors` и `retry` запускаются от пользователя `exchange-connector`.

Состояние службы видно и на платформе: heartbeat раз в минуту (время последней успешной обработки, размер очереди, ошибки). Если сигнал пропал, платформа уведомляет ответственного (п. 3.6.10).

## Обновление

1. `sudo systemctl stop exchange-connector`.
2. Скопировать новые `dist/`, `package.json`, `package-lock.json`; `sudo npm ci --omit=dev`.
3. `check-config`, затем `sudo systemctl start exchange-connector`.

Очередь (`/var/lib/exchange-connector/queue.sqlite`) при обновлении сохраняется: неподтверждённые письма будут отправлены после запуска.

## Восстановление

- Обрыв связи с Exchange или платформой: служба повторяет попытки с нарастающей паузой. Письмо считается переданным только после подтверждения платформы; при неясном результате служба сначала сверяется с платформой (`lookup`) и лишь потом отправляет повторно.
- Перезапуск VM: очередь и контрольная точка в SQLite (WAL, synchronous FULL) переживают перезапуск.
- Потеря очереди: остановить службу, удалить `queue.sqlite*`, запустить. Служба заново прочитает ящик, платформа отбросит дубликаты по источнику и элементу.
- Неверный токен (`401`): отправка останавливается, ошибка видна в `errors` и в журнале. Исправить файл токена, перезапустить службу.
- Заражённые вложения лежат в `/var/lib/exchange-connector/quarantine/` под именем sha256 и на платформу не передаются; разбирает их ИТ-служба Заказчика.

Исходные письма в служебном ящике служба не удаляет и не перемещает до утверждения политики хранения (п. 3.6.7).

## Разработка

```bash
npm ci
npm run typecheck
npm test                                   # мок EWS, фиктивная платформа, сценарии обрыва и перезапуска
npm run build
node dist/cli.js mock-ews --port 8443      # мок EWS для ручной отладки
```

Тесты используют только моки и контрольные письма. Реальный Exchange, VM и выгрузки Заказчика в разработке не используются.

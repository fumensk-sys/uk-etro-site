# Скрипты для локальной сети Заказчика

Запускаются вручную в LAN УК «ЭТРО». В репозитории только код: пароли, выгрузки и отчёты сюда не кладутся.
Оба скрипта ничего не меняют в 1С, Exchange и PMG.

## export-1c-uk-etro.ps1 — выгрузка 1С (ТЗ 3.8)

Windows PowerShell 5.1 **x64** на машине с зарегистрированным `V83.COMConnector` (1С 8.3.27 x64), доступ к серверу 1С `192.168.10.10`.
Пользователю 1С достаточно права чтения.

```powershell
# 1. Только метаданные и план объёма сканов (быстро)
powershell.exe -ExecutionPolicy Bypass -File .\export-1c-uk-etro.ps1

# 2. Со сканами действующих договоров (по умолчанию -OnlyActive:$true, только текущие версии файлов)
powershell.exe -ExecutionPolicy Bypass -File .\export-1c-uk-etro.ps1 -WithScans -Force

# 3. Полный архив сканов трёх видов документов
powershell.exe -ExecutionPolicy Bypass -File .\export-1c-uk-etro.ps1 -WithScans -OnlyActive:$false -Force
```

Результат: `E:\UketroExport\<дата среза>\`:

| Путь | Что это |
|---|---|
| `Реестр-выгрузок.xlsx` | реестр пакетов для загрузчика `scripts/migrate` |
| `S2\P-201…P-212_S2_*.csv` | контрагенты, контакты, здания, помещения, договоры (366 аренды + «С покупателем» для проверки, без 1129 поставщиков), помещения по договорам, допсоглашения, расторжения, статусы, ставки, счётчики, прочие объекты |
| `S2\P-213_S2_Документы\` | присоединённые файлы договоров БП (с `-WithScans`) |
| `S5\P-301_S5_ДокументыДО\` | сканы Документооборота: Договор, Дополнительное соглашение, Акт возврата + `Опись.csv` (с `-WithScans`) |
| `_service\Сопоставление-ДО-БП.csv` | как каждый документ ДО связан с договором БП (ИНН + номер + дата) |
| `_service\Помещения-требуют-решения.csv` | помещения без здания, этажа или площади (ТЗ 3.7.4) |
| `_service\План-файлов-ДО.csv`, `export.log`, `manifest.json` | объём сканов, журнал (без паролей), SHA-256 пакетов |

Проверка выгрузки загрузчиком (на рабочем месте с проектом; см. `docs/MIGRATION-TRIAL.md`):

```powershell
node node_modules\tsx\dist\cli.mjs scripts\migrate\cli.ts check --registry "E:\UketroExport\<дата>\Реестр-выгрузок.xlsx" --rental-kinds "Аренда;Субаренда"
```

Наружу передаётся только `Сводка-без-ПДн.md` из папки отчёта.

## audit-exchange-pmg.ps1 — обследование почтового контура (ТЗ 2.6)

```powershell
# Сеть, сертификаты, EWS/Autodiscover (без входа), SMTP EHLO, DNS, исходящий HTTPS к платформе
powershell.exe -ExecutionPolicy Bypass -File .\audit-exchange-pmg.ps1

# + конфигурация Exchange (только Get-*), чтение «Входящих» служебного ящика через EWS, API PMG
powershell.exe -ExecutionPolicy Bypass -File .\audit-exchange-pmg.ps1 -ExchangeRemote `
  -ServiceMailbox connector@uketro.ru -EwsCredential (Get-Credential) -PmgCredential (Get-Credential)
```

Часть с Exchange Management Shell можно запустить прямо на сервере Exchange (в EMS).
Отчёт пишется в `.\exchange-audit-<дата-время>\report.md` и `report.json`. Исполнителю передаются эти два файла.

# Развёртывание — УК ЭТРО Stage 3

Запрещено: незакоммиченные schema-writes, dev-migrations, demo seed, печать секретов,
Windows-сборка как Linux runtime, переписывание истории.

## Слоты
- blue:3001 и green:3002 на 127.0.0.1
- текущий production (на момент G1–G3): release 20260826-stage2, blue:3001
- кандидат stage3 собирается в свободном слоте (green, если blue живой)
- откат: прежний слот остаётся тёплым

## Порядок
1. Linux/Node 22, `etro-build`, checksummed source.
2. `prisma migrate deploy` на acceptance и production (additive:
   20260826000200 TenantDocument, 20260826000300 Premise.tenantId).
3. Slot env: HELPDESK, ADMIN_PROPERTIES, DOCUMENTS, REPORTS, RATINGS,
   EXCEL_EXPORT = true. Landlord/1C/SBIS/webhooks/drag/meters/settings = false.
4. Acceptance smoke, затем production DB env, smoke, `nginx -t`, symlink, reload.
5. current → новый слот. Прежний — откат.

## Переменные
См. `.env.example`. HOSTNAME=127.0.0.1, абсолютные UPLOAD_DIR / FEEDBACK_DIR /
CACHE_DIR / CATALOG_ASSET_DIR, RELEASE_ID.

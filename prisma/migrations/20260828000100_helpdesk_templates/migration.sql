-- Seed helpdesk templates (reference content, no request rows)
INSERT INTO "RequestTemplate" ("id","name","category","fields","isActive","createdAt")
SELECT * FROM (VALUES
  ('tmpl-roof-leak','Протечка кровли','PLUMBING','[{"key":"place","label":"Место","type":"textarea","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW()),
  ('tmpl-power','Перебои электроснабжения','ELECTRICAL','[{"key":"place","label":"Где пропал свет","type":"textarea","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW()),
  ('tmpl-cleaning','Уборка после ремонта','CLEANING','[{"key":"area","label":"Помещение","type":"text","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW()),
  ('tmpl-lock','Замена замка','OTHER','[{"key":"door","label":"Дверь / вход","type":"text","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW()),
  ('tmpl-vent','ТО вентиляции','OTHER','[{"key":"unit","label":"Установка","type":"text","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW()),
  ('tmpl-clog','Засор канализации','PLUMBING','[{"key":"place","label":"Стояк / точка","type":"text","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW()),
  ('tmpl-light','Не работает освещение','ELECTRICAL','[{"key":"place","label":"Светильник","type":"text","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW()),
  ('tmpl-windows','Мойка витрин','CLEANING','[{"key":"side","label":"Фасад / сторона","type":"text","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW()),
  ('tmpl-door','Скрип двери','OTHER','[{"key":"place","label":"Дверь","type":"text","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW()),
  ('tmpl-riser','Протечка стояка','PLUMBING','[{"key":"floor","label":"Этаж","type":"text","required":true},{"key":"sla","label":"SLA, часов","type":"text"}]',true, NOW())
) AS t(id,name,category,fields,"isActive","createdAt")
WHERE NOT EXISTS (SELECT 1 FROM "RequestTemplate" LIMIT 1);

# Активация SMTP (R4)

Пароль восстановления и письма helpdesk требуют реквизитов Заказчика.

На сервере (под root), без печати значений в чат:

```
install -m 640 /etc/uketro/uketro.env /etc/uketro/uketro.env.bak-smtp
# вписать SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS SMTP_FROM SMTP_SECURE
systemctl restart uketro@blue uketro@green
```

Проверка: `journalctl -u uketro@blue -n 50` — не должно быть `SMTP skip`. Контрольное письмо — через «Забыли пароль» на учётку администратора.

Пока реквизитов нет, UI честно сообщает, что почта не настроена. Это BLOCKED_EXTERNAL.

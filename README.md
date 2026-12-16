# BiChat Messenger

BiChat — защищённый мессенджер с личными и групповыми чатами, звонками, контактами и встроенным кошельком.

## Возможности

- Личные и групповые чаты в реальном времени (WebSocket)
- Голосовые/видео-звонки (WebRTC)
- Контакты и управление диалогами
- Кошелёк и переводы
- PWA и push-уведомления

## Запуск

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python run.py
```

Перед запуском настройте `.env` (см. `.env.example`).

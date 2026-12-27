# Backend Dockerfile для BiChat
FROM python:3.11-slim

WORKDIR /app

# Системные зависимости для сборки asyncpg/cryptography
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

# Устанавливаем Python-зависимости отдельным слоем
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Копируем код приложения
COPY . .

# Каталоги для загрузок/логов и непривилегированный пользователь
RUN mkdir -p /app/uploads /app/logs \
    && useradd --create-home --shell /usr/sbin/nologin appuser \
    && chown -R appuser:appuser /app

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    FLASK_ENV=production \
    SERVER_HOST=0.0.0.0 \
    SERVER_PORT=8000 \
    ALLOW_PUBLIC_BIND=1

USER appuser

# Порт приложения
EXPOSE 8000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')" || exit 1

# Uvicorn (1 worker обязателен: WebSocket/вызовы хранятся в памяти процесса)
CMD ["python", "run.py"]

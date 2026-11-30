#!/bin/sh
# Apply migrations, seed the documented demo accounts (idempotent), then start the API.
set -eu
alembic upgrade head
python -m app.database.seed
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips="*"

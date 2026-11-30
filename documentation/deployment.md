# Deployment guide

Status: the stack has been run and tested locally without containers. The Docker/Compose/Caddy
files are prepared and statically validated, but not yet built in a Docker environment, and the
application has not been deployed to a host. The hosting provider is still to be chosen.

## Services

| Service | Image source | Port | Exposure |
|---|---|---|---|
| `web` | `frontend/Dockerfile` (Node build -> Caddy) | 80, 443 | Public: serves the React app, terminates TLS, proxies `/api/*` |
| `backend` | `backend/Dockerfile` (Python 3.12) | 8000 | Internal network only |
| `sample_target` | `sample_target/Dockerfile` | 8100 | Internal network only. Never publish this port |

Persistent volumes: `backend_data` (SQLite database, generated reports, evidence),
`target_state` (sample-target configuration), `caddy_data` / `caddy_config` (certificates).

## Local HTTPS with Docker Compose

```bash
cp .env.example .env
# Set SAMPLE_TARGET_HARNESS_TOKEN to a random value, e.g. `openssl rand -hex 24`
docker compose up --build
```

Open `https://localhost`. With `SITE_ADDRESS=localhost` Caddy issues a certificate from its own
local CA. Either import that CA's root certificate into your operating system or browser trust store
(copy it out with `docker compose cp web:/data/caddy/pki/authorities/local/root.crt ./caddy-local-root.crt`)
or accept the browser warning for local testing. Service workers and installable PWA features require a
trusted certificate or `http://localhost`.

The backend container runs `alembic upgrade head` and the idempotent demo seed on every start,
then serves the API. Health: `GET /api/health` (liveness) and `GET /api/health/ready` (database,
sample target and scan worker, each reported separately).

## HTTPS on a real domain (when a host is chosen)

1. Point a DNS `A`/`AAAA` record at the server and open ports 80 and 443.
2. In `.env` set `SITE_ADDRESS=your.domain`. Compose derives `PUBLIC_BASE_URL` and `CORS_ORIGINS`
   from it and forces `COOKIE_SECURE=true`.
3. Override the demo passwords (`DEMO_*_PASSWORD`) or set `SEED_DEMO_DATA=false` and create
   accounts from the admin console.
4. `docker compose up -d --build`. Caddy obtains and renews a Let's Encrypt certificate.

Caddy sets HSTS, a restrictive Content-Security-Policy, `X-Frame-Options: DENY`,
`nosniff` and `no-referrer`. Hashed assets are cached immutably; `index.html`, the
service worker and the manifest use `no-cache`; every `/api/*` response is `no-store`.

## Running without Docker (production-like)

```bash
cd frontend && npm ci && npm run build          # static files in frontend/dist
cd backend && alembic upgrade head && python -m app.database.seed
uvicorn app.main:app --host 127.0.0.1 --port 8000 --proxy-headers
uvicorn sample_target.app:app --host 127.0.0.1 --port 8100   # from the repository root
```

Serve `frontend/dist` and proxy `/api` to port 8000 from any TLS-terminating web server, using the
same headers as `frontend/Caddyfile`, and set `COOKIE_SECURE=true`.

## Database

SQLite is the prototype default (`backend/data/promptshield.db`). For PostgreSQL, add a driver
(for example `psycopg[binary]`) to `backend/requirements.txt` and set `DATABASE_URL`. Migrations are
created with `render_as_batch` so the same Alembic history applies to both.

Backup (SQLite): stop the backend or use `sqlite3 promptshield.db ".backup backup.db"`.

## E-mail (required for sign-up and password reset)

Sign-up verification, password reset and account-created messages are sent over SMTP. Configure
your provider in `.env` (never in source code):

```dotenv
PUBLIC_BASE_URL=https://your-domain        # links in e-mails point here (compose sets it from SITE_ADDRESS)
SMTP_HOST=smtp.your-provider.example
SMTP_PORT=587
SMTP_SECURITY=starttls                     # or ssl with port 465
SMTP_USERNAME=...
SMTP_PASSWORD_FILE=/run/secrets/smtp_password   # or SMTP_PASSWORD=...
MAIL_FROM=PromptShield AI <no-reply@your-domain>
```

Most providers also require the sender domain to be verified (SPF/DKIM). After starting, sign up
with a real mailbox and check **Administration > Email delivery**: each message shows *sent*,
*failed* (with a short reason such as an authentication or connection error) or *not configured*.
The application never reports a message as sent unless the SMTP server accepted it.

## Project owner and the private demo-account file

1. Set `OWNER_EMAIL` to the project owner's address.
2. The seed (run by the container entrypoint) creates the three demonstration accounts with random
   passwords and writes them to `PRIVATE_DIR/demo-accounts.md` (Compose: the `owner_private`
   volume, mounted at `/srv/private`, separate from `backend_data`). Plain-text passwords are not
   stored in the database or printed to logs.
3. Sign up with `OWNER_EMAIL`, confirm the e-mailed link, then download the file from
   **Settings > Project owner**. Other accounts get 404.
4. Exclude the `owner_private` volume (or `PRIVATE_DIR`) from unprotected backups. To issue new
   passwords: `docker compose exec backend python -m app.database.seed --rotate-demo-passwords`.

## Operational notes

- Rate limiting is in-process; run a single backend replica, or add a shared limiter before scaling out.
- Logs are structured JSON lines on stdout (`promptshield.audit` logger) plus the `audit_events` table.
- Keep `.env` out of version control; only `.env.example` is committed.

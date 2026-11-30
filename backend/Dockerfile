# PromptShield AI backend (FastAPI). Build context: repository root.
FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /srv/backend
RUN useradd --create-home --uid 10001 psai
COPY backend/requirements.txt ./requirements.txt
RUN pip install -r requirements.txt
COPY backend/ ./
COPY test_library/ /srv/test_library/
RUN mkdir -p /srv/data && chown -R psai:psai /srv/data && chmod +x docker-entrypoint.sh
USER psai
ENV DATA_DIR=/srv/data DATABASE_URL=sqlite:////srv/data/promptshield.db TEST_LIBRARY_DIR=/srv/test_library
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4).status == 200 else 1)"
ENTRYPOINT ["./docker-entrypoint.sh"]

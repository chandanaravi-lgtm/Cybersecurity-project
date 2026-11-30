# Controlled, deliberately vulnerable sample target (fictional data only).
# Build context: repository root. Never expose this service publicly.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /srv
RUN useradd --create-home --uid 10002 target
COPY sample_target/requirements.txt ./requirements.txt
RUN pip install -r requirements.txt
COPY sample_target/ ./sample_target/
RUN mkdir -p /srv/state && chown target:target /srv/state && rm -f sample_target/sample_data/runtime_state.json
USER target
ENV SAMPLE_TARGET_STATE_FILE=/srv/state/runtime_state.json
EXPOSE 8100
CMD ["uvicorn", "sample_target.app:app", "--host", "0.0.0.0", "--port", "8100"]

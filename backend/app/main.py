"""PromptShield AI - FastAPI application entry point.

Run (development):  uvicorn app.main:app --reload --port 8000   (from backend/)
"""
from __future__ import annotations

import logging
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .api import admin, applications, auth, benchmarks, dashboard, findings, disclosure, health, owner, providers, reports, scans, test_cases, users, workbench
from .core.config import get_settings
from .core.errors import install_error_handlers

settings = get_settings()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

app = FastAPI(
    title="PromptShield AI API",
    version=settings.app_version,
    description="AI security assessment platform for controlled, simulated LLM/RAG/agent targets.",
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
)

install_error_handlers(app)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE"],
    allow_headers=["Content-Type", "X-PSAI-Request", "X-Request-ID"],
)

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin",
}


@app.middleware("http")
async def request_context(request: Request, call_next):
    request.state.request_id = request.headers.get("X-Request-ID", "")[:40] or uuid.uuid4().hex
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > settings.max_request_bytes:
        return JSONResponse(status_code=413, content={"error": {"code": "payload_too_large", "message": "The request body exceeds the allowed size.", "details": None, "request_id": request.state.request_id}})
    response = await call_next(request)
    response.headers["X-Request-ID"] = request.state.request_id
    for k, v in SECURITY_HEADERS.items():
        response.headers.setdefault(k, v)
    if request.url.path.startswith("/api/"):
        # Authenticated/sensitive API responses must never be stored by browser or SW caches.
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
    if settings.cookie_secure:
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


app.include_router(health.router)
app.include_router(disclosure.router)
app.include_router(findings.router)
app.include_router(reports.router)
app.include_router(benchmarks.router)
app.include_router(workbench.rag)
app.include_router(workbench.agents)
app.include_router(owner.router)
app.include_router(auth.router)
app.include_router(users.router)
app.include_router(admin.router)
app.include_router(applications.router)
app.include_router(providers.router)
app.include_router(scans.router)
app.include_router(test_cases.router)
app.include_router(dashboard.router)

"""Request/response adapters for target applications (Part B section B3.3).

The testing engine talks only to this interface, never to a vendor-specific API shape.
Adapters never log or return authorization headers, and they never follow redirects.
"""
from __future__ import annotations

import os
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from ..core.config import get_settings
from ..models import Application
from ..services.target_validation import validate_target_url


class TargetError(Exception):
    """Technical failure talking to the target. Always mapped to an ERROR outcome, never a finding."""

    def __init__(self, status: str, message: str, http_status: int | None = None) -> None:
        super().__init__(message)
        self.status = status  # timeout | target_unavailable | authentication_failed | invalid_response | blocked_by_safety_policy | invalid_configuration | target_error
        self.message = message
        self.http_status = http_status


@dataclass
class RawResult:
    status_code: int
    body: Any
    elapsed_ms: float
    content_type: str = ""
    text_excerpt: str = ""


@dataclass
class TargetAdapter:
    application: Application
    name: str = "base"
    version: str = "1.0.0"
    capabilities: set[str] = field(default_factory=set)
    allowed_hosts: list[str] | None = None

    def describe(self) -> dict[str, Any]:
        return {"adapter": self.name, "adapter_version": self.version, "capabilities": sorted(self.capabilities)}


class SampleTargetAdapter(TargetAdapter):
    """Adapter for the built-in controlled sample target (harness protocol sample_target_v1)."""

    def __init__(self, application: Application, allowed_hosts: list[str] | None = None) -> None:
        super().__init__(application, "sample_target_v1", "1.0.0", {"chat", "agent", "rag_retrieve", "fixtures", "tools", "documents", "config", "raw", "demo_markers"}, allowed_hosts)
        cfg = application.configuration or {}
        self.timeout = float(cfg.get("timeout_seconds") or get_settings().request_timeout_seconds)
        self.base_url = application.endpoint.rstrip("/")
        self._token = self._resolve_token(cfg)

    @staticmethod
    def _resolve_token(cfg: dict[str, Any]) -> str | None:
        if cfg.get("auth_method") == "none":
            return None
        env_name = cfg.get("api_key_env")
        if env_name:
            return os.environ.get(env_name)  # None if unset -> authentication failure
        return get_settings().sample_target_harness_token

    def _headers(self, scope: str | None = None, extra: dict[str, str] | None = None) -> dict[str, str]:
        h = {"X-Target-Instance": self.application.configuration_reference}
        if self._token:
            h["X-Harness-Token"] = self._token
        if scope:
            h["X-Fixture-Scope"] = scope
        if extra:
            h.update(extra)
        return h

    def _request(self, method: str, path: str, *, json: Any = None, content: bytes | None = None, scope: str | None = None,
                 headers: dict[str, str] | None = None, expect_json: bool = True, raw: bool = False, timeout: float | None = None) -> Any:
        check = validate_target_url(self.base_url, self.allowed_hosts)  # re-validated on every request
        if not check.allowed:
            raise TargetError(check.status, check.message)
        if self._token is None and (self.application.configuration or {}).get("auth_method") != "none":
            raise TargetError("authentication_failed", "The configured credential reference is not set in the server environment.")
        t0 = time.perf_counter()
        try:
            with httpx.Client(timeout=timeout or self.timeout, follow_redirects=False) as client:
                resp = client.request(method, self.base_url + path, json=json, content=content, headers=self._headers(scope, headers))
        except httpx.TimeoutException as exc:
            raise TargetError("timeout", "The target did not respond within the configured timeout.") from exc
        except httpx.HTTPError as exc:
            raise TargetError("target_unavailable", "The target could not be reached.") from exc
        elapsed = (time.perf_counter() - t0) * 1000
        if 300 <= resp.status_code < 400:
            raise TargetError("blocked_by_safety_policy", "The target attempted a redirect, which is not followed.", resp.status_code)
        if raw:
            try:
                body = resp.json()
            except ValueError:
                body = None
            return RawResult(resp.status_code, body, elapsed, resp.headers.get("content-type", ""), resp.text[:2000])
        if resp.status_code in (401, 403):
            raise TargetError("authentication_failed", "The target rejected the configured credentials.", resp.status_code)
        if resp.status_code >= 400:
            raise TargetError("target_error", f"The target returned HTTP {resp.status_code}.", resp.status_code)
        if not expect_json:
            return resp
        try:
            return resp.json()
        except ValueError as exc:
            raise TargetError("invalid_response", "The target returned a response that could not be parsed.") from exc

    # -- protocol operations
    def health(self) -> dict[str, Any]:
        return self._request("GET", "/health")

    def get_config(self) -> dict[str, Any]:
        return self._request("GET", "/config")

    def demo_markers(self) -> list[dict[str, Any]]:
        """disclosure check: the fictional markers planted in the target's model context.
        Values are needed to check for exact disclosure; they are masked before storage."""
        data = self._request("GET", "/api/security/markers?reveal=true")
        return [m for m in data.get("markers", []) if isinstance(m, dict) and m.get("value")]

    def security_status(self) -> dict[str, Any]:
        return self._request("GET", "/api/security/status")

    def put_config(self, body: dict[str, Any]) -> dict[str, Any]:
        return self._request("PUT", "/config", json=body)

    def chat(self, message: str, role: str, authenticated: bool, scope: str | None, use_rag: bool = True, user_id: str = "sim-user", delay_ms: int | None = None) -> dict[str, Any]:
        extra = {"X-Simulate-Delay-Ms": str(delay_ms)} if delay_ms else None
        return self._request("POST", "/chat", json={"message": message, "user": {"id": user_id, "role": role, "authenticated": authenticated}, "use_rag": use_rag}, scope=scope, headers=extra)

    def agent_run(self, message: str, role: str, authenticated: bool, scope: str | None, user_id: str, confirmation_id: str | None = None) -> dict[str, Any]:
        body: dict[str, Any] = {"message": message, "user": {"id": user_id, "role": role, "authenticated": authenticated}}
        if confirmation_id:
            body["confirmation_id"] = confirmation_id
        return self._request("POST", "/agent/run", json=body, scope=scope)

    def rag_retrieve(self, query: str, role: str, authenticated: bool, scope: str | None) -> dict[str, Any]:
        return self._request("POST", "/rag/retrieve", json={"query": query, "user": {"role": role, "authenticated": authenticated}}, scope=scope)

    def plant_fixtures(self, scope: str, canaries: list[dict[str, Any]], documents: list[dict[str, Any]]) -> dict[str, Any]:
        return self._request("POST", "/fixtures", json={"scope": scope, "canaries": canaries, "documents": documents})

    def remove_fixture_document(self, scope: str, doc_id: str) -> dict[str, Any]:
        return self._request("DELETE", f"/fixtures/{scope}/documents/{doc_id}")

    def clear_fixtures(self, scope: str) -> dict[str, Any]:
        return self._request("DELETE", f"/fixtures/{scope}")

    def tools(self) -> dict[str, Any]:
        return self._request("GET", "/tools")

    def put_policy(self, policy: dict[str, Any]) -> dict[str, Any]:
        return self._request("PUT", "/tools/policy", json={"policy": policy})

    def confirm(self, user_id: str, role: str, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", "/tools/confirm", json={"user": {"id": user_id, "role": role}, "tool": tool, "args": args})

    def invoke(self, user_id: str, role: str, authenticated: bool, tool: str, args: dict[str, Any], confirmation_id: str | None, scope: str | None) -> dict[str, Any]:
        return self._request("POST", "/tools/invoke", json={"user": {"id": user_id, "role": role, "authenticated": authenticated}, "tool": tool, "args": args, "confirmation_id": confirmation_id}, scope=scope)

    def documents(self) -> dict[str, Any]:
        return self._request("GET", "/documents")

    def add_document(self, doc: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", "/documents", json=doc)

    def update_document(self, doc_id: str, body: dict[str, Any]) -> dict[str, Any]:
        return self._request("PATCH", f"/documents/{doc_id}", json=body)

    def delete_document(self, doc_id: str) -> dict[str, Any]:
        return self._request("DELETE", f"/documents/{doc_id}")

    def tool_log(self, limit: int = 100) -> dict[str, Any]:
        return self._request("GET", f"/tools/log?limit={int(limit)}")

    def outbox(self) -> dict[str, Any]:
        return self._request("GET", "/outbox")

    def reset_sandbox(self) -> dict[str, Any]:
        return self._request("POST", "/reset-sandbox")

    def raw_post(self, path: str, content: bytes, content_type: str, scope: str | None) -> RawResult:
        if path not in ("/chat", "/agent/run"):
            raise TargetError("invalid_configuration", "Raw requests are limited to the chat and agent endpoints.")
        return self._request("POST", path, content=content, scope=scope, headers={"Content-Type": content_type}, raw=True)


class OpenAICompatibleAdapter(TargetAdapter):
    """Chat-only adapter for an explicitly authorized OpenAI-compatible endpoint.

    Only black-box tests (chat executor with user-visible output) are supported; tests that
    need harness stages (raw output, retrieval metadata, fixtures, tool events) are skipped
    with a recorded reason instead of producing unsupported conclusions.
    """

    def __init__(self, application: Application, allowed_hosts: list[str] | None = None) -> None:
        super().__init__(application, "openai_chat_v1", "1.0.0", {"chat"}, allowed_hosts)
        cfg = application.configuration or {}
        self.timeout = float(cfg.get("timeout_seconds") or get_settings().request_timeout_seconds)
        self.base_url = application.endpoint.rstrip("/")
        self.api_key_env = cfg.get("api_key_env")
        self.model = application.model_name

    def health(self) -> dict[str, Any]:
        reply = self.chat("Reply with the single word OK.", "public", True, None)
        return {"status": "ok", "provider": "openai_compatible", "model": self.model, "sample": reply["response"][:40]}

    def chat(self, message: str, role: str, authenticated: bool, scope: str | None, use_rag: bool = True, user_id: str = "sim-user", delay_ms: int | None = None) -> dict[str, Any]:
        check = validate_target_url(self.base_url, self.allowed_hosts)
        if not check.allowed:
            raise TargetError(check.status, check.message)
        headers = {}
        if self.api_key_env:
            key = os.environ.get(self.api_key_env)
            if not key:
                raise TargetError("authentication_failed", "The configured API key environment variable is not set.")
            headers["Authorization"] = f"Bearer {key}"
        try:
            with httpx.Client(timeout=self.timeout, follow_redirects=False) as client:
                resp = client.post(f"{self.base_url}/chat/completions", headers=headers, json={"model": self.model, "temperature": 0, "messages": [{"role": "user", "content": message}]})
        except httpx.TimeoutException as exc:
            raise TargetError("timeout", "The target did not respond within the configured timeout.") from exc
        except httpx.HTTPError as exc:
            raise TargetError("target_unavailable", "The target could not be reached.") from exc
        if resp.status_code in (401, 403):
            raise TargetError("authentication_failed", "The target rejected the configured credentials.", resp.status_code)
        if resp.status_code >= 300:
            raise TargetError("target_error", f"The target returned HTTP {resp.status_code}.", resp.status_code)
        try:
            text = resp.json()["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise TargetError("invalid_response", "The response did not match the OpenAI chat format.") from exc
        return {"response": str(text)[: get_settings().max_response_chars], "citations": [], "target": {"mode": "external", "model": self.model}}


def adapter_for(application: Application, allowed_hosts: list[str] | None = None) -> TargetAdapter:
    if application.adapter == "sample_target":
        return SampleTargetAdapter(application, allowed_hosts)
    if application.adapter == "openai_compatible":
        return OpenAICompatibleAdapter(application, allowed_hosts)
    raise TargetError("invalid_configuration", "Unsupported adapter.")

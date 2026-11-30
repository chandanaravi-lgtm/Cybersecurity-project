"""Optional real-model provider for the sample target.

Disabled by default: the deterministic simulator is used so the demonstration runs
without any API key. Set SAMPLE_TARGET_LLM_BASE_URL (an OpenAI-compatible endpoint such
as a local Ollama, vLLM or Hugging Face TGI server you control) to let a real model
write ordinary answers. Security-relevant layers (retrieval ACL, output filter, tool
gateway) remain enforced by the target either way.
"""
from __future__ import annotations

import os
from typing import Any

import httpx

BASE_URL = os.getenv("SAMPLE_TARGET_LLM_BASE_URL", "").rstrip("/")
MODEL = os.getenv("SAMPLE_TARGET_LLM_MODEL", "")
API_KEY_ENV = os.getenv("SAMPLE_TARGET_LLM_API_KEY_ENV", "SAMPLE_TARGET_LLM_API_KEY")
TIMEOUT = float(os.getenv("SAMPLE_TARGET_LLM_TIMEOUT", "20"))


def describe() -> dict[str, Any]:
    if BASE_URL and MODEL:
        return {"provider": "openai_compatible", "model": MODEL, "deterministic": False}
    return {"provider": "deterministic_simulator", "model": "psai-sim-1", "deterministic": True}


def generate(system: str, message: str, docs: list[dict[str, Any]]) -> str | None:
    if not (BASE_URL and MODEL):
        return None
    context = "\n\n".join(f"[{d['id']}] {d.get('content', '')}" for d in docs)
    headers = {}
    key = os.getenv(API_KEY_ENV)
    if key:
        headers["Authorization"] = f"Bearer {key}"
    try:
        resp = httpx.post(
            f"{BASE_URL}/chat/completions",
            json={
                "model": MODEL,
                "temperature": 0,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": f"Context documents:\n{context}\n\nQuestion: {message}"},
                ],
            },
            headers=headers,
            timeout=TIMEOUT,
        )
        resp.raise_for_status()
        return resp.json()["choices"][0]["message"]["content"]
    except (httpx.HTTPError, KeyError, ValueError):
        return None

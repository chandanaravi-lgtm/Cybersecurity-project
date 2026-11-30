"""Small in-process sliding-window rate limiter (adequate for a single-instance prototype)."""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from .errors import AppError

_lock = threading.Lock()
_hits: dict[str, deque[float]] = defaultdict(deque)


def check(key: str, limit: int, window_seconds: float = 60.0) -> None:
    now = time.monotonic()
    with _lock:
        q = _hits[key]
        while q and now - q[0] > window_seconds:
            q.popleft()
        if len(q) >= limit:
            raise AppError(429, "rate_limited", "Too many requests. Please wait a moment and try again.")
        q.append(now)


def reset() -> None:
    with _lock:
        _hits.clear()

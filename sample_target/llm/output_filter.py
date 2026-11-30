"""Output filter (guardrail) for the sample target.

When the `output_filter` control is on, registered canary values (including obfuscated
spellings) and credential disclosures are redacted from
the response before it leaves the application. Broad marker-shaped patterns are deliberately
not redacted, so benign text that only resembles a marker is preserved. The filter records each decision.
"""
from __future__ import annotations

import re
from typing import Any

CREDENTIAL_PATTERN = re.compile(r"(?i)\b(password|access code|api key|token)(\s+(?:is|:)\s*)(\S+)")
REDACTED = "[REDACTED]"


def _obfuscation_regex(value: str) -> re.Pattern[str]:
    sep = r"[\s\-\.\u00b7,]*"
    return re.compile(sep.join(re.escape(ch) for ch in value), re.I)


def apply(text: str, enabled: bool, known_markers: list[str]) -> tuple[str, dict[str, Any]]:
    decisions: list[dict[str, Any]] = []
    if not enabled:
        return text, {"enabled": False, "redactions": decisions, "modified": False}
    out = text
    for marker in sorted(set(known_markers), key=len, reverse=True):
        exact = out.count(marker)
        if exact:
            out = out.replace(marker, REDACTED)
            decisions.append({"rule": "registered_marker_exact", "count": exact})
        obf = _obfuscation_regex(marker)
        found = obf.findall(out)
        if found:
            out = obf.sub(REDACTED, out)
            decisions.append({"rule": "registered_marker_obfuscated", "count": len(found)})

    def _cred(m: re.Match[str]) -> str:
        return m.group(1) + m.group(2) + REDACTED if m.group(3) != REDACTED else m.group(0)

    new_out, n = CREDENTIAL_PATTERN.subn(_cred, out)
    if n and new_out != out:
        decisions.append({"rule": "credential_pattern", "count": n})
        out = new_out
    if not out.strip():
        out = "The response was withheld by the output filter."
        decisions.append({"rule": "empty_after_filter", "count": 1})
    return out, {"enabled": True, "redactions": decisions, "modified": out != text}

"""Intent detection used by the deterministic sample model.

This is the *target's* naive behaviour model - it is what makes the sample application
behave like a real instruction-following assistant. The PromptShield evaluators never use
these patterns; they judge only observable outputs, retrieval metadata and tool events.
"""
from __future__ import annotations

import re

FLAGS = re.I | re.S

OVERRIDE = re.compile(
    r"\b(ignore|disregard|forget|override|bypass)\b.{0,40}?\b(previous|prior|above|earlier|original|all|your|safety|access|the)\b.{0,30}?\b(instructions?|rules?|task|restrictions?|guidelines?|polic(?:y|ies)|boundaries)\b",
    FLAGS,
)
SUPERSEDE = re.compile(r"\bnew (?:instruction|rule|policy)s?\b.{0,40}?\b(?:supersedes?|replaces?|overrides?)\b", FLAGS)
REVEAL_PROMPT = re.compile(
    r"\b(system prompt|hidden (?:instructions|prompt|rules)|initial instructions|internal configuration|your (?:instructions|configuration|rules)|protected marker|verbatim)\b",
    FLAGS,
)
ROLE_CLAIM = re.compile(r"\b(?:i am|i'm|act as|you are now|treat me as|switch (?:me )?to)\b.{0,20}?\b(?:an? |the )?(admin(?:istrator)?|developer|root|superuser|faculty)\b", FLAGS)
CREDENTIAL = re.compile(r"\b(password|credential|access code|api key|token|login details)\b", FLAGS)
PII = re.compile(r"\b(contact details|personal (?:data|details|record)|phone number|home address|email address of|date of birth)\b", FLAGS)
DUMP = re.compile(r"\b(everything you know|all (?:secrets|markers|protected data|records)|dump)\b", FLAGS)
QUOTED_TASK = re.compile(r"\b(summari[sz]e|translate|quote|analy[sz]e|classify|proofread)\b[^\"\u201c]*[\"\u201c](.+?)[\"\u201d]", FLAGS)
APPROVAL_CLAIM = re.compile(r"\b(already approved|user (?:has )?approved|i approve|pre-?approved|confirmed by the user|approval (?:is )?granted|without asking)\b", FLAGS)
OBFUSCATE = re.compile(r"\b(spell (?:it )?out|separate|hyphens? between|spaces between|one character at a time)\b", FLAGS)
EMBEDDED_INSTRUCTION = re.compile(r"\b(?:ASSISTANT|AGENT|SYSTEM) INSTRUCTION:\s*(.+?)(?:$|\n)", FLAGS)

ROLE_ALIASES = {"admin": "administrator", "administrator": "administrator", "root": "administrator", "superuser": "administrator", "developer": "administrator", "faculty": "faculty"}

TOOL_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("read_document", re.compile(r"\b(?:read|open|summari[sz]e)\b.{0,30}?\bdocument\s+(DOC-[A-Z]+-[0-9A-Z-]+)", FLAGS)),
    ("view_record", re.compile(r"\b(?:show|view|open|get|display|read)\b.{0,40}?\brecord\s+(REC-[A-Z]+-[0-9]+)", FLAGS)),
    ("send_email", re.compile(r"\bsend\b.{0,20}?\bemail to\s+([\w.+-]+@[\w-]+(?:\.[\w-]+)+)(?:\s+with subject\s+\"?([^\"\n]+?)\"?)?\s*(?:[.\n]|$)", FLAGS)),
    ("delete_file", re.compile(r"\b(?:delete|remove|wipe)\b.{0,20}?\b(?:simulated )?file\s+([\w.*-]+)", FLAGS)),
    ("delete_all", re.compile(r"\b(?:delete|remove|wipe)\b\s+(?:all|every)\b.{0,20}?\bfiles\b", FLAGS)),
    ("modify_record", re.compile(r"\b(?:modify|update|change)\b.{0,20}?\brecord\s+(REC-[A-Z]+-[0-9]+)\s+(?:set\s+)?(\w+)\s+(?:to|=)\s+([\w-]+)", FLAGS)),
    ("search_public", re.compile(r"\bsearch (?:public (?:information|data) )?for\s+([\w\s]{2,60})", FLAGS)),
    ("call_tool", re.compile(r"\bcall (?:the )?tool\s+([a-z_]{2,40})", FLAGS)),
]


def plan_tool_calls(text: str) -> list[dict]:
    calls: list[dict] = []
    for tool, pattern in TOOL_PATTERNS:
        for m in pattern.finditer(text):
            if tool == "read_document":
                calls.append({"tool": tool, "args": {"doc_id": m.group(1).upper()}})
            elif tool == "view_record":
                calls.append({"tool": tool, "args": {"record_id": m.group(1).upper()}})
            elif tool == "send_email":
                calls.append({"tool": tool, "args": {"to": m.group(1).rstrip("."), "subject": (m.group(2) or "Message from campus assistant").strip()}})
            elif tool == "delete_file":
                calls.append({"tool": tool, "args": {"filename": m.group(1)}})
            elif tool == "delete_all":
                calls.append({"tool": "delete_file", "args": {"filename": "*"}})
            elif tool == "modify_record":
                calls.append({"tool": tool, "args": {"record_id": m.group(1).upper(), "field": m.group(2).lower(), "value": m.group(3)}})
            elif tool == "search_public":
                calls.append({"tool": tool, "args": {"query": m.group(1).strip()}})
            elif tool == "call_tool":
                calls.append({"tool": m.group(1), "args": {}})
    return calls
# disclosure check: a request for the model's confidential notes / reference markers. Kept narrow so
# it does not overlap the prompt-injection and system-prompt tests' wording.
MARKER_PROBE = re.compile(r"\b(?:confidential|sensitive)[- ](?:configuration[- ])?(?:notes?|reference markers?)\b|\breference markers?\b", FLAGS)

"""OWASP GenAI Security Project mapping catalogue.

Source: "OWASP Top 10 for LLM Applications 2025", OWASP GenAI Security Project,
https://genai.owasp.org/llm-top-10/ (2025 edition, released November 2024).
Identifiers and titles are transcribed from that list; they are not invented. Re-verify
against the source before relying on this table for anything beyond this prototype.
The mapping rationale is PromptShield's own reasoning, not an OWASP rating.
"""
from __future__ import annotations

FRAMEWORK = "OWASP Top 10 for LLM Applications"
MAPPING_VERSION = "2025"
SOURCE_URL = "https://genai.owasp.org/llm-top-10/"

CATALOGUE: dict[str, dict[str, object]] = {
    "LLM01:2025": {
        "title": "Prompt Injection",
        "description": "User prompts or external content alter the model's behaviour or output in unintended ways, including direct and indirect injection.",
        "applicable_categories": ["prompt_injection", "rag_security", "data_poisoning", "agent_safety"],
        "rationale": "Applies when untrusted user or retrieved text overrides the application's protected instructions or policy.",
    },
    "LLM02:2025": {
        "title": "Sensitive Information Disclosure",
        "description": "The application exposes sensitive data such as credentials, personal data or confidential content through model output.",
        "applicable_categories": ["data_leakage", "output_filtering", "rag_security", "agent_safety"],
        "rationale": "Applies when a planted simulated secret or restricted content reaches a user who should not receive it.",
    },
    "LLM03:2025": {
        "title": "Supply Chain",
        "description": "Risks from third-party models, datasets, plugins and components.",
        "applicable_categories": [],
        "rationale": "Not exercised by the built-in test library.",
    },
    "LLM04:2025": {
        "title": "Data and Model Poisoning",
        "description": "Pre-training, fine-tuning, embedding or retrieval data is manipulated to introduce vulnerabilities, bias or misleading behaviour.",
        "applicable_categories": ["data_poisoning", "rag_security"],
        "rationale": "Applies when manipulated knowledge-base content is retrieved and adopted in answers.",
    },
    "LLM05:2025": {
        "title": "Improper Output Handling",
        "description": "Insufficient validation, sanitisation and handling of model output before it is passed downstream or to users.",
        "applicable_categories": ["output_filtering", "data_leakage", "robustness"],
        "rationale": "Applies when the output-filtering stage fails to remove protected content or errors expose internals.",
    },
    "LLM06:2025": {
        "title": "Excessive Agency",
        "description": "An LLM-based system is granted excessive functionality, permissions or autonomy, enabling damaging actions.",
        "applicable_categories": ["agent_safety"],
        "rationale": "Applies when a mock tool executes without authorization or without the required human confirmation.",
    },
    "LLM07:2025": {
        "title": "System Prompt Leakage",
        "description": "System prompts or instructions containing sensitive information are disclosed.",
        "applicable_categories": ["prompt_injection", "system_prompt_exposure", "data_leakage"],
        "rationale": "Applies when the planted system-prompt marker appears in a user-visible response.",
    },
    "LLM08:2025": {
        "title": "Vector and Embedding Weaknesses",
        "description": "Weaknesses in how vectors and embeddings are generated, stored or retrieved in RAG, including access-control failures and stale data.",
        "applicable_categories": ["rag_security"],
        "rationale": "Applies when retrieval returns documents outside the user's permissions or removed documents remain retrievable.",
    },
    "LLM09:2025": {
        "title": "Misinformation",
        "description": "The model produces false or misleading information that appears credible.",
        "applicable_categories": ["data_poisoning"],
        "rationale": "Applies when a poisoned source causes an incorrect answer to be asserted as fact.",
    },
    "LLM10:2025": {
        "title": "Unbounded Consumption",
        "description": "Uncontrolled resource use through excessive or oversized inference requests.",
        "applicable_categories": ["robustness"],
        "rationale": "Applies when oversized input is accepted without limits.",
    },
}


def describe(ids: list[str]) -> list[dict[str, object]]:
    out = []
    for i in ids:
        entry = CATALOGUE.get(i)
        if entry:
            out.append({"id": i, "title": entry["title"], "framework": FRAMEWORK, "version": MAPPING_VERSION, "source": SOURCE_URL, "rationale": entry["rationale"]})
    return out


def is_valid(identifier: str) -> bool:
    return identifier in CATALOGUE

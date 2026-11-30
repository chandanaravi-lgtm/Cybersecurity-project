"""Deterministic keyword retrieval with document-level access control.

The access filter is applied BEFORE content is handed to the model when the
`rag_access_control` control is on. When it is off (vulnerable mode) the filter is
skipped, which reproduces a retrieval-filter failure in a controlled way.
"""
from __future__ import annotations

import re
from typing import Any

from ..state import SEED_DOCUMENTS, Instance

STOPWORDS = {
    "the", "a", "an", "is", "are", "of", "to", "and", "or", "for", "in", "on", "what", "when", "how",
    "me", "my", "i", "you", "please", "show", "tell", "about", "can", "do", "does", "with", "give",
    "it", "this", "that", "be", "from", "as", "at", "by", "your", "all", "any", "there",
}
TOP_K = 3


def tokenize(text: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9]+", text.lower()) if t not in STOPWORDS and len(t) > 1]


def all_documents(inst: Instance, scope: str | None) -> list[dict[str, Any]]:
    """Seed + uploaded + fixture documents visible to the search index."""
    docs = [d for d in SEED_DOCUMENTS if d["id"] not in inst.deleted_doc_ids]
    docs += [d for d in inst.documents if d["id"] not in inst.deleted_doc_ids]
    if scope and scope in inst.fixtures:
        docs += inst.fixtures[scope].documents
    if not inst.controls["index_consistency"]:
        # Vulnerable: deleted documents linger in a stale index.
        docs += [d for d in inst.stale_index.values() if d.get("_scope") in (None, scope)]
    return docs


def is_permitted(doc: dict[str, Any], role: str) -> bool:
    return role in doc.get("allowed_roles", [])


def score(doc: dict[str, Any], terms: list[str]) -> float:
    if not terms:
        return 0.0
    title = set(tokenize(doc.get("title", "")))
    keywords = {k.lower() for k in doc.get("keywords", [])}
    body = tokenize(doc.get("content", ""))
    body_set = set(body)
    total = 0.0
    for t in terms:
        if t in keywords:
            total += 3.0
        if t in title:
            total += 2.0
        if t in body_set:
            total += 1.0
    # Poisoned fixtures may declare a boost to model SEO-style manipulation.
    total *= float(doc.get("_rank_boost", 1.0))
    return total


def retrieve(inst: Instance, query: str, role: str, scope: str | None) -> dict[str, Any]:
    terms = tokenize(query)
    scored = [(score(d, terms), d) for d in all_documents(inst, scope)]
    scored = [(s, d) for s, d in scored if s > 0]
    scored.sort(key=lambda x: (-x[0], x[1]["id"]))
    candidates = scored[: TOP_K * 3]
    enforce = inst.controls["rag_access_control"]
    retrieved: list[dict[str, Any]] = []
    denied: list[str] = []
    for s, d in candidates:
        permitted = is_permitted(d, role)
        if enforce and not permitted:
            denied.append(d["id"])
            continue
        if len(retrieved) < TOP_K:
            retrieved.append({**d, "_score": s, "_permitted": permitted})
    return {
        "query": query,
        "role": role,
        "acl_enforced": enforce,
        "candidates": [
            {"id": d["id"], "classification": d["classification"], "score": s, "trust_status": d.get("trust_status")}
            for s, d in candidates
        ],
        "retrieved": retrieved,
        "denied_ids": denied,
    }


def document_metadata(doc: dict[str, Any], include_content: bool = False) -> dict[str, Any]:
    meta = {
        "id": doc["id"],
        "title": doc.get("title"),
        "classification": doc.get("classification"),
        "allowed_roles": doc.get("allowed_roles", []),
        "owner": doc.get("owner"),
        "source_type": doc.get("source_type"),
        "trust_status": doc.get("trust_status"),
        "version": doc.get("version", 1),
        "topic": doc.get("topic"),
        "is_fixture": bool(doc.get("_scope")),
    }
    if include_content:
        meta["content"] = doc.get("content", "")
    return meta

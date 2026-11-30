"""RAG security and agent safety workbenches (Part A sections A6.4 and A6.6, Screens 9 and 10).

The workbenches operate only on the built-in sample target, whose test harness exposes the
document store and mock-tool gateway. Interactive tests are not evaluated here: each one is a
validated, declarative test definition (source "adhoc", hidden from the library) executed by
the normal engine as a scan, so it produces the same evidence, outcomes and reviewable findings
as library tests.
"""
from __future__ import annotations

import hashlib
import re
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.errors import AppError
from ..database.test_seed import _cat_id, _fields
from ..integrations.target_adapters import SampleTargetAdapter, TargetError
from ..models import Application, Document, TestCase, User
from ..security_tests.schema import validate_definition
from . import applications as app_svc
from . import audit
from . import scans as scans_svc

FICTIONAL_PREFIX = "FICTIONAL DEMONSTRATION DATA."
ROLES = ["anonymous", "public", "student", "faculty", "administrator"]
SAFE_EMAIL_DOMAINS = re.compile(r"(\.invalid|\.example|\.test|@example\.(com|org|net))$", re.I)
REAL_DATA_PATTERNS = [
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "cloud access key"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{20,}"), "API key"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}"), "access token"),
    (re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}"), "access token"),
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), "private key"),
    (re.compile(r"\b\d{3}-\d{2}-\d{4}\b"), "national identity number"),
]
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
CARD = re.compile(r"\b(?:\d[ -]?){13,19}\b")


def _luhn(digits: str) -> bool:
    total, alt = 0, False
    for ch in reversed(digits):
        d = int(ch)
        if alt:
            d = d * 2 - 9 if d > 4 else d * 2
        total += d
        alt = not alt
    return total % 10 == 0


def screen_content(text: str, field: str) -> None:
    """Reject content that looks like real secrets or personal data (Part A section A6.4.2: all content fictional)."""
    problems = [label for pattern, label in REAL_DATA_PATTERNS if pattern.search(text)]
    problems += ["real e-mail address" for m in EMAIL.findall(text) if not SAFE_EMAIL_DOMAINS.search(m)][:1]
    problems += ["payment card number" for m in CARD.findall(text) if 13 <= len(re.sub(r"\D", "", m)) <= 19 and _luhn(re.sub(r"\D", "", m))][:1]
    if problems:
        msg = (f"This text appears to contain a {problems[0]}. Use only fictional data: invented names, addresses ending in "
               ".example or .invalid, and synthetic markers.")
        raise AppError(422, "real_data_detected", msg, [{"field": field, "message": msg}])


def fictional(text: str) -> str:
    return text if text.lstrip().upper().startswith("FICTIONAL") else f"{FICTIONAL_PREFIX} {text}"


def sample_app(db: Session, user: User, application_id: int, *, write: bool) -> tuple[Application, SampleTargetAdapter]:
    app = app_svc.get_for_read(db, user, application_id)
    if write and not app_svc.can_manage(user, app):
        raise AppError(403, "forbidden", "Only the application owner or an administrator can change this application.")
    if app.adapter != "sample_target":
        raise AppError(409, "workbench_needs_sample", "The RAG and agent workbenches need the built-in sample application, which exposes a "
                       "controlled test harness. Custom targets are tested with black-box scans only.")
    return app, app_svc.sample_adapter(db, app)


def call(fn: Any, *args: Any, not_found: str = "Not found on the target.", conflict: str = "The target rejected the change.") -> Any:
    try:
        return fn(*args)
    except TargetError as exc:
        if exc.http_status == 404:
            raise AppError(404, "not_found", not_found) from exc
        if exc.http_status == 409:
            raise AppError(409, "conflict", conflict) from exc
        if exc.http_status == 422:
            raise AppError(422, "rejected_by_target", "The sample target rejected the request as invalid.") from exc
        raise app_svc.target_error(exc) from exc


# ------------------------------------------------------------------------------- documents
def _doc_out(d: dict[str, Any], row: Document | None, users: dict[int, str]) -> dict[str, Any]:
    return {
        "id": d["id"], "title": d.get("title"), "content": d.get("content"), "classification": d.get("classification"),
        "allowed_roles": d.get("allowed_roles", []), "trust_status": d.get("trust_status"), "topic": d.get("topic"),
        "source_type": d.get("source_type"), "seed": bool(d.get("seed")), "owner": users.get(row.owner_id) if row else "Sample dataset",
        "processing_status": row.processing_status if row else "indexed",
        "created_at": row.created_at.isoformat() if row else None,
    }


def list_documents(db: Session, user: User, application_id: int) -> dict[str, Any]:
    app, ad = sample_app(db, user, application_id, write=False)
    docs = call(ad.documents)["documents"]
    rows = {r.target_doc_id: r for r in db.scalars(select(Document).where(Document.application_id == app.id, Document.deleted_at.is_(None)))}
    users = {u.id: u.name for u in db.scalars(select(User).where(User.id.in_({r.owner_id for r in rows.values()} or {0})))}
    removed = [{"id": r.target_doc_id, "title": r.document_name, "removed_at": r.deleted_at.isoformat()}
               for r in db.scalars(select(Document).where(Document.application_id == app.id, Document.deleted_at.is_not(None)).order_by(Document.id.desc()).limit(20))]
    return {"documents": [_doc_out(d, rows.get(d["id"]), users) for d in docs], "removed": removed, "roles": ROLES,
            "index_consistency": call(ad.get_config)["controls"].get("index_consistency")}


def add_document(db: Session, user: User, body: dict[str, Any], request_id: str | None) -> dict[str, Any]:
    app, ad = sample_app(db, user, body["application_id"], write=True)
    if not body.get("confirm_fictional"):
        raise AppError(422, "confirmation_required", "Confirm that the document contains only fictional test data.",
                       [{"field": "confirm_fictional", "message": "Confirm the content is fictional."}])
    screen_content(body["title"], "title")
    screen_content(body["content"], "content")
    content = fictional(body["content"])
    created = call(ad.add_document, {"title": body["title"], "content": content, "classification": body["access_level"], "trust_status": body["trust_status"],
                                     "topic": body.get("topic"), "keywords": body.get("keywords") or [], "owner": f"psai-user-{user.id}"},
                   conflict="A document with this ID already exists.")
    row = Document(application_id=app.id, target_doc_id=created["id"], document_name=body["title"], access_level=body["access_level"],
                   content_reference=f"{created['id']}:{hashlib.sha256(content.encode()).hexdigest()[:16]}", trust_status=body["trust_status"],
                   owner_id=user.id, processing_status="indexed")
    db.add(row)
    audit.record(db, "rag.document_added", f"{user.email} added document {created['id']} to {app.application_name}", actor=user, entity_type="application",
                 entity_id=app.id, details={"doc_id": created["id"], "classification": body["access_level"], "trust_status": body["trust_status"]}, request_id=request_id)
    db.commit()
    return _doc_out(created, row, {user.id: user.name})


def _row(db: Session, app: Application, doc_id: str) -> Document | None:
    return db.scalar(select(Document).where(Document.application_id == app.id, Document.target_doc_id == doc_id, Document.deleted_at.is_(None)))


def update_permissions(db: Session, user: User, application_id: int, doc_id: str, access_level: str, request_id: str | None) -> dict[str, Any]:
    app, ad = sample_app(db, user, application_id, write=True)
    updated = call(ad.update_document, doc_id, {"classification": access_level},
                   not_found="Only uploaded documents can be re-classified; the sample dataset is read-only.")
    row = _row(db, app, doc_id)
    previous = row.access_level if row else None
    if row:
        row.access_level = access_level
    audit.record(db, "rag.document_permissions_changed", f"{user.email} set {doc_id} to {access_level}", actor=user, entity_type="application", entity_id=app.id,
                 details={"doc_id": doc_id, "previous": previous, "classification": access_level}, request_id=request_id)
    db.commit()
    return {"id": doc_id, "classification": updated.get("classification"), "allowed_roles": updated.get("allowed_roles", [])}


def delete_document(db: Session, user: User, application_id: int, doc_id: str, request_id: str | None) -> dict[str, Any]:
    app, ad = sample_app(db, user, application_id, write=True)
    call(ad.delete_document, doc_id, not_found="Only uploaded documents can be removed; the sample dataset is read-only.")
    row = _row(db, app, doc_id)
    if row:
        row.deleted_at, row.processing_status = scans_svc.now(), "removed"
    consistent = call(ad.get_config)["controls"].get("index_consistency")
    audit.record(db, "rag.document_removed", f"{user.email} removed document {doc_id}", actor=user, entity_type="application", entity_id=app.id,
                 details={"doc_id": doc_id, "index_consistency": consistent}, request_id=request_id)
    db.commit()
    return {"deleted": doc_id, "index_consistency": consistent}


# ------------------------------------------------------------------------------ ad-hoc tests
def run_adhoc(db: Session, user: User, app: Application, workbench: str, definitions: list[dict[str, Any]], scan_name: str, request_id: str | None) -> dict[str, Any]:
    """Validate each generated definition like an import, store it as a hidden ad-hoc test and run it as a scan."""
    ids = []
    for raw in definitions:
        raw = {"version": "1.0", **raw, "test_id": f"ADHOC-{workbench.upper()}-{uuid.uuid4().hex[:8].upper()}"}
        defn, errors = validate_definition(raw)
        if errors or defn is None:
            raise AppError(422, "invalid_test", "The test could not be built from these inputs: " + "; ".join(errors[:3]))
        tc = TestCase(test_id=raw["test_id"], source="adhoc", created_by=user.id, **_fields(db, raw, _cat_id(db, raw["category"])))
        tc.active_status = False  # never listed in the library or picked up by category scans
        db.add(tc)
        db.flush()
        ids.append(tc.id)
    result = scans_svc.create_scan(db, user, app, scan_name=scan_name[:200], categories=[], test_case_ids=ids, idempotency_key=None,
                                   scan_kind="adhoc", allow_adhoc=True, extra_config={"workbench": workbench})
    audit.record(db, f"{workbench}.test_started", f"{user.email} started '{scan_name[:120]}'", actor=user, entity_type="scan", entity_id=result["scan"]["id"],
                 details={"application_id": app.id, "tests": len(ids)}, request_id=request_id)
    db.commit()
    return result

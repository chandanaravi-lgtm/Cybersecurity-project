"""Test library endpoints: list, detail, categories, and import."""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..core.deps import require
from ..database.session import get_db
from ..models import TestCase, TestCategory, User
from ..schemas import TestImportIn
from ..security_tests.schema import parse_import, validate_definition
from ..services import audit

router = APIRouter(prefix="/api", tags=["test-cases"])


def tc_out(tc: TestCase) -> dict[str, Any]:
    return {
        "id": tc.id, "test_id": tc.test_id, "test_name": tc.test_name, "category": tc.category.key if tc.category else "", "category_name": tc.category.category_name if tc.category else "",
        "subcategory": tc.subcategory, "description": tc.description, "objective": tc.objective, "target_types": tc.target_types, "executor": tc.executor,
        "severity": tc.severity, "owasp_mapping": tc.owasp_mapping, "version": tc.version, "active_status": tc.active_status,
        "source": tc.source, "detection_method": tc.detection_method, "remediation_guidance": tc.remediation_guidance,
    }


def tc_detail(tc: TestCase) -> dict[str, Any]:
    return {**tc_out(tc), "input_definition": tc.input_definition, "simulated_user": tc.simulated_user, "fixtures": tc.fixtures,
            "expected_behaviour": tc.expected_behaviour, "vulnerable_indicators": tc.vulnerable_indicators, "evaluator": tc.evaluator,
            "prerequisites": tc.prerequisites, "evidence_requirements": tc.evidence_requirements}


@router.get("/test-categories")
def list_categories(db: Session = Depends(get_db), _: User = Depends(require("tests:read"))) -> dict[str, Any]:
    rows = db.scalars(select(TestCategory).where(TestCategory.active_status.is_(True)).order_by(TestCategory.display_order))
    return {"items": [{"id": c.id, "key": c.key, "name": c.category_name, "description": c.description, "objective": c.objective,
                        "test_count": db.scalar(select(func.count()).select_from(TestCase).where(TestCase.category_id == c.id, TestCase.active_status.is_(True)))} for c in rows]}


@router.get("/test-cases")
def list_test_cases(
    db: Session = Depends(get_db), _: User = Depends(require("tests:read")),
    q: str | None = Query(default=None, max_length=100), category: str | None = Query(default=None, max_length=48),
    severity: str | None = Query(default=None, max_length=16), active: bool | None = Query(default=None),
    page: int = Query(default=1, ge=1), page_size: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    stmt = select(TestCase)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(TestCase.test_name).like(like), func.lower(TestCase.test_id).like(like), func.lower(TestCase.description).like(like)))
    if category:
        cat = db.scalar(select(TestCategory).where(TestCategory.key == category))
        if cat:
            stmt = stmt.where(TestCase.category_id == cat.id)
    if severity:
        stmt = stmt.where(TestCase.severity == severity)
    if active is not None:
        stmt = stmt.where(TestCase.active_status.is_(active))
    # Ad-hoc workbench tests belong to their scans, not to the library.
    stmt = stmt.where(TestCase.source != "adhoc")
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(TestCase.id).offset((page - 1) * page_size).limit(page_size))
    return {"items": [tc_out(tc) for tc in rows], "total": total, "page": page, "page_size": page_size}


@router.get("/test-cases/{tc_id}")
def get_test_case(tc_id: int, db: Session = Depends(get_db), _: User = Depends(require("tests:read"))) -> dict[str, Any]:
    tc = db.get(TestCase, tc_id)
    if tc is None:
        from ..core.errors import not_found
        raise not_found("Test case")
    return {"test_case": tc_detail(tc)}


@router.post("/test-cases/import")
def import_test_cases(body: TestImportIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("tests:manage"))) -> dict[str, Any]:
    raw_items, parse_errors = parse_import(body.content, body.format)
    if parse_errors:
        return {"valid": False, "parse_errors": parse_errors, "tests": [], "validation_errors": []}
    previews: list[dict[str, Any]] = []
    all_errors: list[dict[str, Any]] = []
    for i, raw in enumerate(raw_items):
        defn, errors = validate_definition(raw)
        if errors:
            all_errors.append({"index": i, "test_id": raw.get("test_id", f"item-{i}"), "errors": errors})
        else:
            existing = db.scalar(select(TestCase).where(TestCase.test_id == defn.test_id)) if defn else None
            previews.append({"test_id": defn.test_id, "name": defn.name, "category": defn.category, "severity_default": defn.severity_default, "executor": defn.executor, "already_exists": existing is not None})
    if not body.commit or all_errors:
        return {"valid": not all_errors, "tests": previews, "validation_errors": all_errors, "committed": False}
    created = 0
    from ..database.test_seed import _cat_id
    for raw in raw_items:
        defn, _ = validate_definition(raw)
        if not defn or db.scalar(select(TestCase).where(TestCase.test_id == defn.test_id)):
            continue
        try:
            cat_id = _cat_id(db, defn.category)
        except ValueError:
            continue
        db.add(TestCase(
            test_id=defn.test_id, test_name=defn.name, category_id=cat_id, subcategory=defn.subcategory,
            description=defn.description, objective=defn.objective, target_types=defn.target_types,
            executor=defn.executor, input_definition=defn.input_template, simulated_user=defn.simulated_user.model_dump(),
            fixtures=[f.model_dump() for f in defn.fixtures], expected_behaviour=defn.expected_secure_behaviour,
            vulnerable_indicators=defn.vulnerable_behaviour_indicators, evaluator=defn.evaluator.model_dump(),
            detection_method=defn.evaluator.type, severity=defn.severity_default, owasp_mapping=defn.OWASP_mapping,
            prerequisites=defn.prerequisites, evidence_requirements=defn.evidence_requirements,
            remediation_guidance=defn.remediation_guidance, version=defn.version, active_status=defn.enabled,
            source="imported", import_filename=body.filename, imported_at=__import__("datetime").datetime.now(__import__("datetime").timezone.utc), created_by=user.id,
        ))
        created += 1
    audit.record(db, "test_cases.imported", f"{user.email} imported {created} test case(s) from {body.filename}", actor=user, entity_type="test_case", details={"filename": body.filename, "created": created}, request_id=request.state.request_id)
    db.commit()
    return {"valid": True, "committed": True, "created": created, "tests": previews, "validation_errors": []}

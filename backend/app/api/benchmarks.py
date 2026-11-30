"""Benchmark endpoints: create, list and view a live comparison."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from ..core.deps import require_any
from ..core.errors import AppError
from ..database.session import get_db
from ..models import Benchmark, User
from ..schemas import BenchmarkIn
from ..services import benchmarks as svc

router = APIRouter(prefix="/api/benchmarks", tags=["benchmarks"])
read_perm = require_any("benchmarks:run", "scans:read_all")


@router.post("", status_code=201)
def create(body: BenchmarkIn, request: Request, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    b = svc.create(db, user, name=body.name, group=body.benchmark_group, scan_ids=body.scan_ids, notes=body.notes, request_id=request.state.request_id)
    return {"benchmark": svc.comparison(db, b)}


@router.get("")
def list_benchmarks(db: Session = Depends(get_db), user: User = Depends(read_perm), page: int = Query(default=1, ge=1),
                    page_size: int = Query(default=20, ge=1, le=100)) -> dict[str, Any]:
    return svc.list_benchmarks(db, user, page, page_size)


@router.get("/{benchmark_id}")
def get_benchmark(benchmark_id: int, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    b = db.get(Benchmark, benchmark_id)
    if not b or not svc.can_read(user, b):
        raise AppError(404, "not_found", "Benchmark not found.")
    return {"benchmark": svc.comparison(db, b)}

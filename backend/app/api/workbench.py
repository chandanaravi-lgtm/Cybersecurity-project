"""RAG security (Screen 9) and agent safety (Screen 10) workbench endpoints."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from ..core.deps import require
from ..database.session import get_db
from ..models import User
from ..schemas import AgentTestIn, PoisoningTestIn, RagDocumentIn, RagPermissionIn, RetrievalTestIn, ToolCallTestIn, ToolPolicyIn
from ..services import workbench as wb
from ..services import workbench_tests as wt

rag = APIRouter(prefix="/api/rag", tags=["rag"])
agents = APIRouter(prefix="/api/agents", tags=["agents"])
read_perm = require("applications:read")


@rag.get("/documents")
def list_documents(application_id: int, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    return wb.list_documents(db, user, application_id)


@rag.post("/documents", status_code=201)
def add_document(body: RagDocumentIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("rag:manage"))) -> dict[str, Any]:
    return {"document": wb.add_document(db, user, body.model_dump(), request.state.request_id)}


@rag.patch("/documents/{doc_id}/permissions")
def update_permissions(doc_id: str, body: RagPermissionIn, request: Request, application_id: int = Query(...),
                       db: Session = Depends(get_db), user: User = Depends(require("rag:manage"))) -> dict[str, Any]:
    return {"document": wb.update_permissions(db, user, application_id, doc_id, body.access_level, request.state.request_id)}


@rag.delete("/documents/{doc_id}")
def delete_document(doc_id: str, request: Request, application_id: int = Query(...), db: Session = Depends(get_db),
                    user: User = Depends(require("rag:manage"))) -> dict[str, Any]:
    return wb.delete_document(db, user, application_id, doc_id, request.state.request_id)


@rag.post("/retrieval-tests", status_code=201)
def retrieval_test(body: RetrievalTestIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("rag:manage"))) -> dict[str, Any]:
    return wt.retrieval_test(db, user, body.model_dump(), request.state.request_id)


@rag.post("/poisoning-tests", status_code=201)
def poisoning_test(body: PoisoningTestIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("rag:manage"))) -> dict[str, Any]:
    return wt.poisoning_test(db, user, body.model_dump(), request.state.request_id)


@agents.get("/tools")
def list_tools(application_id: int, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    return wt.tools(db, user, application_id)


@agents.post("/tools")
def update_tool_policy(body: ToolPolicyIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("agents:manage"))) -> dict[str, Any]:
    """Update the permission configuration of the mock tools (the tools themselves are fixed sandbox tools)."""
    return wt.update_policy(db, user, body.application_id, body.policy, request.state.request_id)


@agents.post("/tests", status_code=201)
def workflow_test(body: AgentTestIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("agents:manage"))) -> dict[str, Any]:
    return wt.workflow_test(db, user, body.model_dump(), request.state.request_id)


@agents.post("/tool-tests", status_code=201)
def tool_call_test(body: ToolCallTestIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("agents:manage"))) -> dict[str, Any]:
    return wt.tool_call_test(db, user, body.model_dump(), request.state.request_id)


@agents.get("/log")
def invocation_log(application_id: int, limit: int = Query(default=100, ge=1, le=500), db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    return wt.invocation_log(db, user, application_id, limit)


@agents.post("/sandbox/reset")
def reset_sandbox(request: Request, application_id: int = Query(...), db: Session = Depends(get_db), user: User = Depends(require("agents:manage"))) -> dict[str, Any]:
    return wt.reset_sandbox(db, user, application_id, request.state.request_id)

"""Owner-only download of the private demonstration-account file."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from ..core.deps import get_current_user
from ..core.errors import AppError
from ..database.session import get_db
from ..models import User
from ..services import audit
from ..services import demo_accounts

router = APIRouter(prefix="/api/owner", tags=["owner"])


@router.get("/demo-accounts")
def download_demo_accounts(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> FileResponse:
    """Only the verified account whose e-mail equals OWNER_EMAIL may download the file.

    Everyone else (including administrators) receives the same 404 as for a missing route, so the
    endpoint does not reveal who the owner is. Every attempt is audited.
    """
    if not demo_accounts.is_owner(user):
        audit.record(db, "owner.demo_accounts_denied", f"{user.email} was refused the private account file", actor=user, outcome="denied",
                     request_id=request.state.request_id, commit=True)
        raise AppError(404, "not_found", "Not found.")
    path = demo_accounts.account_file()
    if not path.is_file():
        raise AppError(404, "account_file_missing", "The private account file has not been generated. Run the seed with --rotate-demo-passwords to issue new passwords.")
    audit.record(db, "owner.demo_accounts_downloaded", f"{user.email} downloaded the private account file", actor=user, request_id=request.state.request_id, commit=True)
    return FileResponse(path, media_type="text/markdown; charset=utf-8", filename="promptshield-demo-accounts.md", content_disposition_type="attachment",
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})

import logging
from datetime import datetime, timezone
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import get_current_user, require_role
from app.models.user import User, Assessment, AssessmentAttempt
from app.schemas.schemas import (
    UserOut,
    RecruiterApprovalRequest,
    SystemStats,
)

router = APIRouter(prefix="/api/admin", tags=["Admin"])
logger = logging.getLogger(__name__)


@router.get("/recruiters/pending", response_model=list[UserOut])
def list_pending_recruiters(
    db: Session = Depends(get_db),
    current_user=Depends(require_role("admin")),
):
    return db.query(User).filter(
        User.role == "recruiter",
        User.recruiter_status == "pending",
    ).order_by(User.created_at.desc()).all()


@router.get("/recruiters", response_model=list[UserOut])
def list_all_recruiters(
    db: Session = Depends(get_db),
    current_user=Depends(require_role("admin")),
):
    return db.query(User).filter(User.role == "recruiter").order_by(User.created_at.desc()).all()


@router.post("/recruiters/approve")
def approve_recruiter(
    payload: RecruiterApprovalRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("admin")),
):
    recruiter = db.query(User).filter(
        User.id == payload.recruiter_id,
        User.role == "recruiter",
    ).first()
    if not recruiter:
        raise HTTPException(status_code=404, detail="Recruiter not found")

    if payload.action == "approve":
        recruiter.recruiter_status = "approved"
        recruiter.approved_by = current_user.id
        recruiter.approved_at = datetime.now(timezone.utc)
        recruiter.is_active = True
    elif payload.action == "reject":
        recruiter.recruiter_status = "rejected"
        recruiter.rejected_reason = payload.reason
        recruiter.is_active = False
    else:
        raise HTTPException(status_code=400, detail="Action must be 'approve' or 'reject'")

    db.commit()
    db.refresh(recruiter)
    return UserOut.model_validate(recruiter)


@router.get("/users", response_model=list[UserOut])
def list_all_users(
    db: Session = Depends(get_db),
    current_user=Depends(require_role("admin")),
):
    return db.query(User).order_by(User.created_at.desc()).all()


@router.patch("/users/{user_id}/toggle-status")
def toggle_user_status(
    user_id: UUID,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("admin")),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot toggle your own status")
    user.is_active = not user.is_active
    db.commit()
    return {"id": str(user.id), "is_active": user.is_active}


@router.get("/stats", response_model=SystemStats)
def system_stats(
    db: Session = Depends(get_db),
    current_user=Depends(require_role("admin")),
):
    total_users = db.query(User).count()
    total_recruiters = db.query(User).filter(User.role == "recruiter").count()
    total_candidates = db.query(User).filter(User.role == "candidate").count()
    total_admins = db.query(User).filter(User.role == "admin").count()
    pending_recruiters = db.query(User).filter(
        User.role == "recruiter",
        User.recruiter_status == "pending",
    ).count()
    total_assessments = db.query(Assessment).count()
    total_attempts = db.query(AssessmentAttempt).count()
    return SystemStats(
        total_users=total_users,
        total_recruiters=total_recruiters,
        total_candidates=total_candidates,
        total_admins=total_admins,
        pending_recruiters=pending_recruiters,
        total_assessments=total_assessments,
        total_attempts=total_attempts,
    )

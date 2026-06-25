import logging
from typing import List
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import get_current_user, require_role
from app.models.user import Assessment, Question
from app.schemas.schemas import (
    AssessmentCreateRequest,
    AssessmentOut,
    QuestionOut,
    DuplicateAssessmentResponse,
    QuestionCreateRequest,
    QuestionUpdateRequest,
    QuestionBatchRequest,
)

router = APIRouter(prefix="/api/assessments", tags=["Assessments"])


logger = logging.getLogger(__name__)

@router.post("/create", response_model=AssessmentOut, status_code=201)
def create_assessment(
    payload: AssessmentCreateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    # Recruiter must be approved to create assessments
    if current_user.role == "recruiter" and current_user.recruiter_status != "approved":
        raise HTTPException(
            status_code=403,
            detail="Your recruiter account is awaiting approval. You cannot create assessments yet.",
        )

    logger.info("=== CREATE ASSESSMENT ENTERED ===")
    logger.info("Payload title=%s role=%s types=%s", payload.title, payload.role, payload.types)
    # sanitize pass_score to safe range
    if payload.pass_score is not None:
        payload.pass_score = max(0, min(100, int(payload.pass_score)))
    # sanitize section_cutoffs to only include selected types and valid percentages
    if getattr(payload, "section_cutoffs", None):
        cleaned: dict = {}
        for k, v in (payload.section_cutoffs or {}).items():
            if k not in payload.types:
                continue
            try:
                fv = float(v)
            except Exception:
                continue
            if fv < 0:
                fv = 0.0
            if fv > 100:
                fv = 100.0
            cleaned[k] = fv
        payload.section_cutoffs = cleaned

    # Validate start_date before end_date
    if payload.start_date and payload.end_date and payload.start_date > payload.end_date:
        raise HTTPException(status_code=400, detail="start_date must be before end_date")

    logger.info("Creating Assessment object...")
    assessment = Assessment(
        recruiter_id=current_user.id,
        title=payload.title,
        role=payload.role,
        types=payload.types,
        duration_minutes=payload.duration_minutes,
        proctoring_enabled=payload.proctoring,
        adaptive=payload.adaptive,
        start_date=payload.start_date,
        end_date=payload.end_date,
        pass_score=payload.pass_score if hasattr(payload, "pass_score") else 70,
        proctoring_options=payload.proctoring_options if hasattr(payload, "proctoring_options") else None,
        section_cutoffs=payload.section_cutoffs if hasattr(payload, "section_cutoffs") else None,
        status="draft",
    )
    db.add(assessment)
    logger.info("About to commit assessment to DB...")
    db.commit()
    logger.info("Assessment committed. About to refresh...")
    db.refresh(assessment)
    logger.info("Assessment created with id=%s", assessment.id)
    return assessment


@router.get("/list", response_model=List[AssessmentOut])
def list_assessments(
    status: str = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    query = db.query(Assessment).filter(Assessment.recruiter_id == current_user.id)
    if status:
        query = query.filter(Assessment.status == status)
    return query.order_by(Assessment.created_at.desc()).all()


@router.get("/{assessment_id}", response_model=AssessmentOut)
def get_assessment(
    assessment_id: UUID,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    a = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assessment not found")
    return a


@router.get("/{assessment_id}/questions", response_model=List[QuestionOut])
def get_questions(
    assessment_id: UUID,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    a = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assessment not found")
    questions = (
        db.query(Question)
        .filter(Question.assessment_id == assessment_id)
        .order_by(Question.order)
        .all()
    )
    # Hide correct_answer from candidates
    if current_user.role == "candidate":
        for q in questions:
            q.correct_answer = None
    return questions


@router.patch("/{assessment_id}/status")
def update_status(
    assessment_id: UUID,
    status: str,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    a = db.query(Assessment).filter(
        Assessment.id == assessment_id,
        Assessment.recruiter_id == current_user.id,
    ).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assessment not found")
    if status not in ("draft", "active", "archived"):
        raise HTTPException(status_code=400, detail="Invalid status")
    a.status = status
    db.commit()
    return {"id": str(assessment_id), "status": status}


@router.delete("/{assessment_id}", status_code=204)
def delete_assessment(
    assessment_id: UUID,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    a = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assessment not found")
    if current_user.role != "admin" and a.recruiter_id != current_user.id:
        raise HTTPException(status_code=404, detail="Assessment not found")
    db.delete(a)
    db.commit()


@router.post("/{assessment_id}/duplicate", response_model=DuplicateAssessmentResponse, status_code=201)
def duplicate_assessment(
    assessment_id: UUID,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    from copy import deepcopy
    import re

    original = db.query(Assessment).filter(
        Assessment.id == assessment_id,
        Assessment.recruiter_id == current_user.id,
    ).first()
    if not original:
        raise HTTPException(status_code=404, detail="Assessment not found")

    base_title = original.title
    match = re.search(r" \(Copy(?: (\d+))?\)$", base_title)
    if match:
        num = int(match.group(1)) + 1 if match.group(1) else 2
        new_title = re.sub(r" \(Copy(?: \d+)?\)$", f" (Copy {num})", base_title)
    else:
        new_title = f"{base_title} (Copy)"

    new_assessment = Assessment(
        recruiter_id=current_user.id,
        title=new_title,
        role=original.role,
        types=deepcopy(original.types),
        duration_minutes=original.duration_minutes,
        proctoring_enabled=original.proctoring_enabled,
        adaptive=original.adaptive,
        start_date=original.start_date,
        end_date=original.end_date,
        pass_score=original.pass_score,
        proctoring_options=deepcopy(original.proctoring_options),
        section_cutoffs=deepcopy(original.section_cutoffs),
        status="draft",
    )
    db.add(new_assessment)
    db.flush()

    original_questions = (
        db.query(Question)
        .filter(Question.assessment_id == assessment_id)
        .order_by(Question.order)
        .all()
    )

    for q in original_questions:
        new_q = Question(
            assessment_id=new_assessment.id,
            type=q.type,
            difficulty=q.difficulty,
            prompt=q.prompt,
            options=deepcopy(q.options),
            correct_answer=q.correct_answer,
            test_cases=deepcopy(q.test_cases),
            points=q.points,
            order=q.order,
        )
        db.add(new_q)

    db.commit()
    db.refresh(new_assessment)

    return DuplicateAssessmentResponse(
        id=new_assessment.id,
        title=new_assessment.title,
        status=new_assessment.status,
        question_count=len(original_questions),
        message="Assessment duplicated successfully",
    )


@router.post("/{assessment_id}/questions", response_model=QuestionOut, status_code=201)
def add_question(
    assessment_id: UUID,
    payload: QuestionCreateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    a = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assessment not found")
    if current_user.role != "admin" and a.recruiter_id != current_user.id:
        raise HTTPException(status_code=404, detail="Assessment not found")

    max_order = db.query(Question.order).filter(
        Question.assessment_id == assessment_id,
    ).order_by(Question.order.desc()).first()
    next_order = (max_order[0] + 1) if max_order else 0

    question = Question(
        assessment_id=a.id,
        type=payload.type,
        difficulty=payload.difficulty,
        prompt=payload.prompt,
        options=payload.options,
        correct_answer=payload.correct_answer,
        test_cases=payload.test_cases,
        points=payload.points,
        order=next_order,
    )
    db.add(question)
    db.commit()
    db.refresh(question)
    return question


@router.put("/{assessment_id}/questions/{question_id}", response_model=QuestionOut)
def update_question(
    assessment_id: UUID,
    question_id: UUID,
    payload: QuestionUpdateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    a = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assessment not found")
    if current_user.role != "admin" and a.recruiter_id != current_user.id:
        raise HTTPException(status_code=404, detail="Assessment not found")

    q = db.query(Question).filter(
        Question.id == question_id,
        Question.assessment_id == assessment_id,
    ).first()
    if not q:
        raise HTTPException(status_code=404, detail="Question not found")

    update_data = payload.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(q, field, value)
    db.commit()
    db.refresh(q)
    return q


@router.delete("/{assessment_id}/questions/{question_id}", status_code=204)
def delete_question(
    assessment_id: UUID,
    question_id: UUID,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    a = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assessment not found")
    if current_user.role != "admin" and a.recruiter_id != current_user.id:
        raise HTTPException(status_code=404, detail="Assessment not found")

    q = db.query(Question).filter(
        Question.id == question_id,
        Question.assessment_id == assessment_id,
    ).first()
    if not q:
        raise HTTPException(status_code=404, detail="Question not found")
    db.delete(q)
    db.commit()


@router.post("/{assessment_id}/questions/batch", status_code=201)
def batch_save_questions(
    assessment_id: UUID,
    payload: QuestionBatchRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    a = db.query(Assessment).filter(Assessment.id == assessment_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Assessment not found")
    if current_user.role != "admin" and a.recruiter_id != current_user.id:
        raise HTTPException(status_code=404, detail="Assessment not found")

    db.query(Question).filter(Question.assessment_id == assessment_id).delete()

    saved = []
    for i, qd in enumerate(payload.questions):
        question = Question(
            assessment_id=a.id,
            type=qd.type,
            difficulty=qd.difficulty,
            prompt=qd.prompt,
            options=qd.options,
            correct_answer=qd.correct_answer,
            test_cases=qd.test_cases,
            points=qd.points,
            order=i,
        )
        db.add(question)
        saved.append(question)
    db.commit()
    for q in saved:
        db.refresh(q)
    return {"saved": len(saved), "questions": saved}

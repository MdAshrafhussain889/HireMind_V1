import logging
from uuid import UUID
from datetime import date, datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import get_current_user, require_role
from app.models.user import Assessment, AssessmentAttempt, CandidateAnswer, CodeSubmission, ProctorEvent, Question
from app.schemas.schemas import MCQAnswersSubmitRequest, MCQAnswerOut
router = APIRouter(prefix="/api/attempts", tags=["Attempts"])
logger = logging.getLogger(__name__)


def compute_deterministic_score(assessment_id: UUID, attempt_id: UUID, db: Session) -> dict:
    qrs = db.query(Question).filter(Question.assessment_id == assessment_id).all()
    total_possible = sum(q.points or 0 for q in qrs)
    if total_possible <= 0:
        return {"total_score": 0, "per_question_scores": []}

    answers = db.query(CandidateAnswer).filter(CandidateAnswer.attempt_id == attempt_id).all()
    answer_map = {a.question_id: a for a in answers}

    submissions = (
        db.query(CodeSubmission)
        .filter(CodeSubmission.attempt_id == attempt_id)
        .order_by(CodeSubmission.submitted_at.desc())
        .all()
    )
    latest_sub = {}
    for s in submissions:
        latest_sub.setdefault(s.question_id, s)

    total_earned = 0
    per_question_scores = []
    for q in qrs:
        earned = 0
        if q.type in ("mcq", "aptitude"):
            ans = answer_map.get(q.id)
            if ans and ans.is_correct:
                earned = q.points or 0
        elif q.type in ("coding", "sql"):
            sub = latest_sub.get(q.id)
            if sub and sub.total_cases and sub.total_cases > 0:
                ratio = float(sub.passed_cases or 0) / float(sub.total_cases)
                earned = (q.points or 0) * ratio
        total_earned += earned
        per_question_scores.append({
            "question_id": str(q.id),
            "type": q.type,
            "points": q.points or 0,
            "earned": earned,
        })

    total_score_pct = round((total_earned / total_possible) * 100, 1)
    return {
        "total_score": total_score_pct,
        "total_earned": total_earned,
        "total_possible": total_possible,
        "per_question_scores": per_question_scores,
    }


@router.post("/start/{assessment_id}", status_code=201)
def start_attempt(
    assessment_id: UUID,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Start a new assessment attempt for the authenticated candidate."""
    assessment = db.query(Assessment).filter(
        Assessment.id == assessment_id,
        Assessment.status == "active",
    ).first()
    if not assessment:
        raise HTTPException(status_code=404, detail="Active assessment not found")

    today_utc = datetime.now(timezone.utc).date()
    if assessment.start_date and today_utc < assessment.start_date - timedelta(days=1):
        raise HTTPException(
            status_code=403,
            detail=f"This assessment is not yet open. It opens on {assessment.start_date}.",
        )
    if assessment.end_date and today_utc > assessment.end_date + timedelta(days=1):
        raise HTTPException(
            status_code=403,
            detail=f"This assessment closed on {assessment.end_date} and is no longer available.",
        )

    # Only one attempt allowed per candidate per assessment
    existing = db.query(AssessmentAttempt).filter(
        AssessmentAttempt.assessment_id == assessment_id,
        AssessmentAttempt.candidate_id == current_user.id,
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="You have already attempted this assessment")

    attempt = AssessmentAttempt(
        assessment_id=assessment_id,
        candidate_id=current_user.id,
    )
    db.add(attempt)
    db.commit()
    db.refresh(attempt)

    return {
        "attempt_id": str(attempt.id),
        "assessment_id": str(assessment_id),
        "duration_minutes": assessment.duration_minutes,
        "proctoring_enabled": assessment.proctoring_enabled,
        "status": "in_progress",
        "started_at": attempt.started_at.isoformat(),
    }


@router.post("/{attempt_id}/submit")
def submit_attempt(
    attempt_id: UUID,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Mark an attempt as submitted and auto-trigger evaluation."""
    attempt = db.query(AssessmentAttempt).filter(
        AssessmentAttempt.id == attempt_id,
        AssessmentAttempt.candidate_id == current_user.id,
        AssessmentAttempt.status == "in_progress",
    ).first()
    if not attempt:
        raise HTTPException(status_code=404, detail="In-progress attempt not found")

    now = datetime.now(timezone.utc)
    attempt.status = "submitted"
    attempt.submitted_at = now

    # Close any duplicate in-progress attempts for the same assessment
    db.query(AssessmentAttempt).filter(
        AssessmentAttempt.assessment_id == attempt.assessment_id,
        AssessmentAttempt.candidate_id == current_user.id,
        AssessmentAttempt.status == "in_progress",
        AssessmentAttempt.id != attempt.id,
    ).update({"status": "submitted", "submitted_at": now})

    db.commit()
    db.refresh(attempt)

    # Auto-trigger evaluation
    try:
        from app.services import ai_service

        assessment = db.query(Assessment).filter(Assessment.id == attempt.assessment_id).first()

        # Enrich code submissions
        enriched_code = []
        code_submissions = (
            db.query(CodeSubmission)
            .filter(CodeSubmission.attempt_id == attempt.id)
            .order_by(CodeSubmission.submitted_at.desc())
            .all()
        )
        latest_by_question = {}
        for sub in code_submissions:
            latest_by_question.setdefault(sub.question_id, sub)

        per_question_results = []
        for sub in latest_by_question.values():
            q = db.query(Question).filter(Question.id == sub.question_id).first()
            enriched_code.append({
                "prompt": q.prompt if q else "N/A",
                "language": sub.language,
                "code": sub.code,
                "passed_cases": sub.passed_cases,
                "total_cases": sub.total_cases,
                "verdict": sub.verdict,
                "runtime_ms": sub.runtime_ms,
                "memory_kb": sub.memory_kb,
            })
            per_question_results.append({
                "question_id": str(sub.question_id),
                "type": "coding",
                "prompt": q.prompt if q else "N/A",
                "verdict": sub.verdict,
                "passed_cases": sub.passed_cases,
                "total_cases": sub.total_cases,
            })

        # Enrich MCQ answers
        enriched_mcq = []
        stored_answers = (
            db.query(CandidateAnswer)
            .filter(CandidateAnswer.attempt_id == attempt.id)
            .all()
        )
        for ans in stored_answers:
            q = ans.question
            correct_idx = None
            if q and q.correct_answer is not None:
                try:
                    correct_idx = int(q.correct_answer)
                except ValueError:
                    pass
            enriched_mcq.append({
                "prompt": q.prompt if q else "N/A",
                "answer_index": ans.answer_index,
                "answer_text": ans.answer_text,
                "correct_index": correct_idx,
                "is_correct": ans.is_correct,
            })
            per_question_results.append({
                "question_id": str(ans.question_id),
                "type": q.type if q else "mcq",
                "prompt": q.prompt if q else "N/A",
                "answer_index": ans.answer_index,
                "is_correct": ans.is_correct,
                "correct_index": correct_idx,
            })

        VIOLATION_WEIGHTS = {
            "tab_switch": 5, "face_missing": 10, "fullscreen_exit": 8,
            "multi_face": 15, "copy_paste": 12, "audio_anomaly": 10,
            "devtools_opened": 15, "window_blur": 3, "other": 3,
        }

        proctor_events = (
            db.query(ProctorEvent)
            .filter(ProctorEvent.attempt_id == attempt.id)
            .order_by(ProctorEvent.timestamp)
            .all()
        )
        total_penalty = sum(VIOLATION_WEIGHTS.get(e.event_type, 3) for e in proctor_events)

        risk_level = "low"
        if total_penalty >= 50:
            risk_level = "high"
        elif total_penalty >= 20:
            risk_level = "medium"

        report = ai_service.evaluate_candidate(
            role=assessment.role,
            types=assessment.types or [],
            code_submissions=enriched_code,
            mcq_answers=enriched_mcq,
            proctoring_data={
                "total_events": len(proctor_events),
                "total_penalty_score": total_penalty,
                "cheating_risk": risk_level,
                "event_summary": [
                    {
                        "event_type": e.event_type,
                        "timestamp": e.timestamp.isoformat() if e.timestamp else None,
                        "metadata": e.metadata_,
                    }
                    for e in proctor_events
                ],
            },
        )

        report["per_question_results"] = per_question_results

        # Override AI composite_score with deterministic point-based calculation
        det = compute_deterministic_score(assessment.id, attempt.id, db)
        composite_score = det["total_score"]
        report["composite_score"] = composite_score
        report["deterministic_scoring"] = det

        pass_threshold = float(assessment.pass_score or 0)
        report["result"] = "PASS" if (composite_score or 0) >= pass_threshold else "FAIL"

        attempt.evaluation_report = report
        attempt.total_score = composite_score
        attempt.technical_score = report.get("technical_score")
        attempt.behavioral_score = report.get("behavioral_score")
        attempt.proctoring_summary = {
            "total_penalty_score": total_penalty,
            "cheating_risk": risk_level,
        }
        attempt.status = "evaluated"

        try:
            total_score = max(0.0, min(100.0, float(composite_score or 0)))
            pass_threshold = float(assessment.pass_score or 0)
            attempt.passed = total_score >= pass_threshold
        except Exception:
            attempt.passed = None

        db.commit()
        logger.info("Auto-evaluation succeeded for attempt %s composite=%s", attempt_id, composite_score)
    except Exception as e:
        logger.exception("Auto-evaluation failed for attempt %s: %s", attempt_id, e)

    return {
        "attempt_id": str(attempt.id),
        "status": attempt.status,
        "submitted_at": attempt.submitted_at.isoformat() if attempt.submitted_at else None,
    }


@router.post("/{attempt_id}/answers", response_model=list[MCQAnswerOut])
def submit_mcq_answers(
    attempt_id: UUID,
    payload: MCQAnswersSubmitRequest,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Create or update MCQ/aptitude answers for an in-progress attempt."""
    if not payload.answers:
        raise HTTPException(status_code=400, detail="At least one answer is required")

    attempt = db.query(AssessmentAttempt).filter(
        AssessmentAttempt.id == attempt_id,
        AssessmentAttempt.candidate_id == current_user.id,
        AssessmentAttempt.status == "in_progress",
    ).first()
    if not attempt:
        raise HTTPException(status_code=404, detail="In-progress attempt not found")

    saved_answers = []
    for item in payload.answers:
        if item.answer_index is None and item.answer_text is None:
            raise HTTPException(
                status_code=400,
                detail=f"Answer is required for question {item.question_id}",
            )

        question = db.query(Question).filter(
            Question.id == item.question_id,
            Question.assessment_id == attempt.assessment_id,
        ).first()
        if not question:
            raise HTTPException(status_code=404, detail=f"Question {item.question_id} not found")

        if question.type not in ("mcq", "aptitude"):
            raise HTTPException(
                status_code=400,
                detail=f"Question {item.question_id} is not an MCQ/aptitude question",
            )

        if (
            item.answer_index is not None
            and question.options
            and not 0 <= item.answer_index < len(question.options)
        ):
            raise HTTPException(
                status_code=400,
                detail=f"Answer index out of range for question {item.question_id}",
            )

        is_correct = None
        if question.correct_answer is not None:
            try:
                is_correct = item.answer_index == int(question.correct_answer)
            except ValueError:
                if item.answer_text is not None:
                    is_correct = item.answer_text.strip().lower() == question.correct_answer.strip().lower()
                else:
                    ca_str = str(question.correct_answer).strip()
                    import re as _re
                    letter_match = _re.match(r'^([A-Da-d])(?:[.)\s]|$)', ca_str)
                    if letter_match:
                        letter_idx = {'A': 0, 'B': 1, 'C': 2, 'D': 3}.get(letter_match.group(1).upper())
                        if letter_idx is not None and item.answer_index is not None:
                            is_correct = item.answer_index == letter_idx

        answer = db.query(CandidateAnswer).filter(
            CandidateAnswer.attempt_id == attempt.id,
            CandidateAnswer.question_id == question.id,
        ).first()

        if answer:
            answer.answer_index = item.answer_index
            answer.answer_text = item.answer_text
            answer.is_correct = is_correct
            answer.submitted_at = datetime.now(timezone.utc)
        else:
            answer = CandidateAnswer(
                attempt_id=attempt.id,
                question_id=question.id,
                answer_index=item.answer_index,
                answer_text=item.answer_text,
                is_correct=is_correct,
            )
            db.add(answer)

        saved_answers.append(answer)

    db.commit()
    for answer in saved_answers:
        db.refresh(answer)

    return saved_answers


@router.get("/my")
def my_attempts(
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """List all attempts for the current candidate."""
    attempts = (
        db.query(AssessmentAttempt)
        .filter(AssessmentAttempt.candidate_id == current_user.id)
        .order_by(AssessmentAttempt.started_at.desc())
        .all()
    )
    return [
        {
            "attempt_id": str(a.id),
            "assessment_id": str(a.assessment_id),
            "status": a.status,
            "total_score": a.total_score,
            "passed": a.passed,
            "started_at": a.started_at.isoformat() if a.started_at else None,
            "submitted_at": a.submitted_at.isoformat() if a.submitted_at else None,
        }
        for a in attempts
    ]


@router.get("/recruiter/all")
def all_attempts(
    assessment_id: UUID = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    """List all attempts — recruiter view."""
    from app.models.user import User
    query = (
        db.query(AssessmentAttempt)
        .join(Assessment, AssessmentAttempt.assessment_id == Assessment.id)
    )
    if current_user.role != "admin":
        query = query.filter(Assessment.recruiter_id == current_user.id)
    if assessment_id:
        query = query.filter(AssessmentAttempt.assessment_id == assessment_id)
    attempts = query.order_by(AssessmentAttempt.submitted_at.desc()).all()

    result = []
    for a in attempts:
        candidate = db.query(User).filter(User.id == a.candidate_id).first()
        result_val = None
        if a.passed is True:
            result_val = "PASS"
        elif a.passed is False:
            result_val = "FAIL"
        elif a.status == "evaluated" and a.evaluation_report:
            result_val = (a.evaluation_report or {}).get("result")
        result.append({
            "attempt_id": str(a.id),
            "assessment_id": str(a.assessment_id),
            "candidate_id": str(a.candidate_id),
            "candidate_name": candidate.name if candidate else "Unknown",
            "candidate_email": candidate.email if candidate else "Unknown",
            "status": a.status,
            "total_score": a.total_score,
            "passed": a.passed,
            "result": result_val,
            "submitted_at": a.submitted_at.isoformat() if a.submitted_at else None,
        })
    return result


@router.get("/{attempt_id}")
def get_attempt(
    attempt_id: UUID,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Get attempt details including remaining time."""
    attempt = db.query(AssessmentAttempt).filter(
        AssessmentAttempt.id == attempt_id,
    ).first()
    if not attempt:
        raise HTTPException(status_code=404, detail="Attempt not found")
    if current_user.role == "candidate" and attempt.candidate_id != current_user.id:
        raise HTTPException(status_code=403, detail="Access denied")

    assessment = attempt.assessment
    elapsed = 0
    if attempt.started_at:
        elapsed = (datetime.now(timezone.utc) - attempt.started_at).total_seconds()
    remaining = max(0, (assessment.duration_minutes * 60) - elapsed)

    return {
        "attempt_id": str(attempt.id),
        "assessment_id": str(attempt.assessment_id),
        "status": attempt.status,
        "remaining_seconds": int(remaining),
        "started_at": attempt.started_at.isoformat() if attempt.started_at else None,
    }

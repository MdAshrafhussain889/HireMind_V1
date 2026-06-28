from fastapi import APIRouter, Depends, HTTPException
import concurrent.futures
import logging
import re
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import get_current_user, require_role
from app.models.user import Assessment, AssessmentAttempt, CandidateAnswer, CodeSubmission, Question
from app.schemas.schemas import AdaptiveDifficultyRequest, GenerateQuestionsRequest, EvaluateRequest
from app.services import ai_service

router = APIRouter(prefix="/api/ai", tags=["AI"])
logger = logging.getLogger(__name__)

MAX_RETRIES = 3


def _generate_type(
    role: str,
    skills: list[str],
    difficulty: str,
    q_type: str,
    count: int,
    job_description: str | None,
    experience_level: str | None,
    attempt: int,
) -> list[dict]:
    """Generate one question type with logging. Returns list of question dicts or raises."""
    logger.info("Generating type=%s count=%d attempt=%d/%d", q_type, count, attempt, MAX_RETRIES)
    return ai_service.generate_questions(
        role, skills, difficulty, q_type, count,
        job_description, experience_level,
    )


@router.post("/generate-questions")
def generate_questions(
    payload: GenerateQuestionsRequest,
    assessment_id: str = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    """
    Generate questions via AI and optionally save them to an assessment.
    Retries failed sections up to MAX_RETRIES times.
    Validates expected vs actual counts before saving.
    """
    import time as _time
    _route_start = _time.perf_counter()
    logger.info("=== GENERATE QUESTIONS ENTERED ===")
    logger.info("assessment_id=%s types=%s counts=%s", assessment_id, payload.types, payload.counts)

    raw_counts = payload.counts or {}
    counts_map: dict = {}
    for k, v in (raw_counts.items() if isinstance(raw_counts, dict) else []):
        if k in payload.types:
            try:
                iv = int(v)
            except Exception:
                continue
            counts_map[k] = max(0, min(iv, 200))

    difficulties = getattr(payload, "difficulties", None) or {}

    all_questions: list[dict] = []
    seen_type_count: dict[str, int] = {}

    def _count_questions(qtype: str) -> int:
        return sum(1 for q in all_questions if q.get("type") == qtype)

    # ---- initial parallel pass ----
    max_workers = min(4, max(1, len(payload.types)))
    errors: list[str] = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as ex:
        fut_map = {}
        for q_type in payload.types:
            per_type_count = counts_map.get(q_type, max(0, min(int(getattr(payload, "count", 1)), 200)))
            per_type_difficulty = difficulties.get(q_type, payload.difficulty)
            logger.info("Submit type=%s count=%d difficulty=%s", q_type, per_type_count, per_type_difficulty)
            fut = ex.submit(
                _generate_type,
                payload.role, payload.skills, per_type_difficulty,
                q_type, per_type_count, payload.job_description, payload.experience_level,
                1,
            )
            fut_map[fut] = q_type

        done, not_done = concurrent.futures.wait(list(fut_map.keys()), timeout=120)
        for fut in not_done:
            q_type = fut_map.get(fut, "unknown")
            logger.error("Task timed out for type=%s", q_type)
            fut.cancel()

        for fut in done:
            q_type = fut_map.get(fut)
            try:
                questions = fut.result()
                for q in (questions or []):
                    if q.get("type") != q_type:
                        q["type"] = q_type
                all_questions.extend(questions or [])
                logger.info("Initial pass: type=%s got %d questions", q_type, len(questions or []))
                for i, q in enumerate(questions or []):
                    opts = q.get("options")
                    logger.debug("  route item[%d] type=%s prompt=%.50s options=%s ca=%s", i, q.get("type"), q.get("prompt",""), f"list({len(opts)})" if isinstance(opts, list) else type(opts).__name__, q.get("correct_answer"))
            except Exception as e:
                logger.error("Initial pass failed for type=%s: %s", q_type, e)
                errors.append(f"{q_type}: {e}")

    # ---- retry failed or under-counted sections ----
    for q_type in payload.types:
        expected = counts_map.get(q_type, 0)
        for attempt in range(2, MAX_RETRIES + 1):
            current = _count_questions(q_type)
            if current >= expected:
                break
            logger.warning("Type=%s expected=%d got=%d retrying (%d/%d)", q_type, expected, current, attempt, MAX_RETRIES)
            try:
                questions = _generate_type(
                    payload.role, payload.skills, difficulties.get(q_type, payload.difficulty),
                    q_type, expected - current, payload.job_description, payload.experience_level,
                    attempt,
                )
                for q in (questions or []):
                    if q.get("type") != q_type:
                        q["type"] = q_type
                all_questions.extend(questions or [])
                logger.info("Retry %d for type=%s got %d more questions (total=%d)", attempt, q_type, len(questions or []), _count_questions(q_type))
            except Exception as e:
                logger.error("Retry %d failed for type=%s: %s", attempt, q_type, e)
                if attempt == MAX_RETRIES:
                    errors.append(f"{q_type}: {e}")

    _elapsed = _time.perf_counter() - _route_start
    logger.info("Generation complete after %.2fs. errors=%d total_questions=%d", _elapsed, len(errors), len(all_questions))
    for q_type in payload.types:
        expected = counts_map.get(q_type, 0)
        actual = _count_questions(q_type)
        logger.info("  Section %s: expected=%d actual=%d", q_type, expected, actual)

    # Verify generated MCQ/aptitude answers
    if all_questions:
        try:
            all_questions = ai_service.verify_answers(all_questions)
        except Exception as ve:
            logger.error("Answer verification error: %s", ve)

    # ---- validate counts ----
    missing: list[str] = []
    for q_type in payload.types:
        expected = counts_map.get(q_type, 0)
        actual = _count_questions(q_type)
        if actual < expected:
            missing.append(f"{q_type}: expected {expected}, got {actual}")

    if missing and not all_questions:
        raise HTTPException(
            status_code=502,
            detail=f"AI question generation failed for all types: {'; '.join(errors)}",
        )

    # ---- validate all questions before saving ----
    TECH_KEYWORDS = re.compile(
        r"\b(AI|GenAI|LLM|Prompt Engineering|RAG|Python|Java|JavaScript|TypeScript|React|Vue|Angular|SQL|NoSQL|Docker|Kubernetes|API|REST|GraphQL|Machine Learning|Deep Learning|Neural Network|TensorFlow|PyTorch|Node\.?js|Express|FastAPI|Django|Flask|CSS|HTML|AWS|GCP|Azure|CI/CD|Git|Agile|Scrum)\b",
        flags=re.IGNORECASE,
    )
    valid_questions = []
    seen_prompts: set[str] = set()
    for q in all_questions:
        qtype = q.get("type", "")
        opts = q.get("options")
        ca = q.get("correct_answer")
        prompt = str(q.get("prompt",""))
        prompt_norm = re.sub(r"\s+", " ", prompt).strip().lower()[:100]

        if qtype in ("mcq", "aptitude"):
            if not (isinstance(opts, list) and len(opts) == 4 and ca is not None and isinstance(ca, int) and 0 <= ca <= 3):
                logger.warning("Skipping invalid %s — missing options/correct_answer. prompt=%.60s", qtype, prompt[:60])
                continue
            if qtype == "aptitude" and TECH_KEYWORDS.search(prompt + " " + " ".join(str(o) for o in (opts or []))):
                logger.warning("Skipping aptitude with technical content — prompt=%.60s", prompt[:60])
                continue
        if prompt_norm in seen_prompts:
            logger.warning("Skipping duplicate question — prompt=%.60s", prompt[:60])
            continue
        seen_prompts.add(prompt_norm)
        valid_questions.append(q)
    dropped = len(all_questions) - len(valid_questions)
    if dropped:
        logger.warning("Dropped %d invalid/duplicate questions before saving", dropped)
    all_questions = valid_questions

    # ---- persist to assessment ----
    if assessment_id:
        logger.info("Persisting %d questions to assessment_id=%s", len(all_questions), assessment_id)
        a = db.query(Assessment).filter(Assessment.id == assessment_id).first()
        if not a:
            raise HTTPException(status_code=404, detail="Assessment not found")

        saved = []
        for i, q in enumerate(all_questions):
            opts_val = q.get("options")
            ca_val = q.get("correct_answer")
            logger.info("SAVE: question[%d] type=%s options=%s ca=%s prompt=%.50s", i, q.get("type"), f"list({len(opts_val)})" if isinstance(opts_val, list) else repr(opts_val), repr(ca_val), str(q.get("prompt",""))[:50])
            question = Question(
                assessment_id=a.id,
                type=q.get("type", "mcq"),
                difficulty=q.get("difficulty", payload.difficulty),
                prompt=q.get("prompt", ""),
                options=opts_val,
                correct_answer=ca_val,
                test_cases=q.get("test_cases"),
                points=q.get("points", 10),
                order=i,
            )
            db.add(question)
            saved.append(question)
        db.commit()
        logger.info("Committed %d questions.", len(saved))

        return {
            "generated": len(all_questions),
            "saved_to_assessment": assessment_id,
            "partial": bool(missing),
            "missing": missing if missing else None,
            "questions": [
                {
                    "id": str(q.id),
                    "type": q.type,
                    "difficulty": q.difficulty,
                    "prompt": q.prompt,
                    "options": q.options,
                    "correct_answer": q.correct_answer,
                    "test_cases": q.test_cases,
                    "points": q.points,
                }
                for q in saved
            ],
        }

    return {
        "generated": len(all_questions),
        "questions": all_questions,
        "partial": bool(missing),
        "missing": missing if missing else None,
    }


@router.post("/evaluate")
def evaluate_candidate(
    payload: EvaluateRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_role("recruiter", "admin")),
):
    """
    Evaluate a candidate's full attempt using GPT-4o.
    Stores evaluation report in the attempt record.
    """
    attempt = db.query(AssessmentAttempt).filter(
        AssessmentAttempt.id == payload.attempt_id
    ).first()
    if not attempt:
        raise HTTPException(status_code=404, detail="Attempt not found")

    assessment = attempt.assessment
    if current_user.role == "recruiter" and assessment.recruiter_id != current_user.id:
        raise HTTPException(status_code=403, detail="Access denied")

    if attempt.status not in ("submitted", "evaluated"):
        raise HTTPException(status_code=400, detail="Attempt must be submitted before evaluation")

    # Enrich code submissions with question data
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

    if latest_by_question:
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

    fallback_code_submissions = payload.code_submissions if not enriched_code else []
    for sub in fallback_code_submissions:
        q = db.query(Question).filter(Question.id == sub.get("question_id")).first()
        enriched_code.append({
            "prompt": q.prompt if q else "N/A",
            "language": sub.get("language"),
            "code": sub.get("code"),
            "passed_cases": sub.get("passed_cases", 0),
            "total_cases": sub.get("total_cases", 0),
            "verdict": sub.get("verdict"),
        })

    # Enrich MCQ answers
    enriched_mcq = []
    stored_answers = (
        db.query(CandidateAnswer)
        .filter(CandidateAnswer.attempt_id == attempt.id)
        .all()
    )

    if stored_answers:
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

    fallback_mcq_answers = payload.mcq_answers if not enriched_mcq else []
    for ans in fallback_mcq_answers:
        q = db.query(Question).filter(Question.id == ans.get("question_id")).first()
        correct_idx = None
        is_correct = False
        if q and q.correct_answer is not None:
            try:
                correct_idx = int(q.correct_answer)
                is_correct = ans.get("answer_index") == correct_idx
            except ValueError:
                pass
        enriched_mcq.append({
            "prompt": q.prompt if q else "N/A",
            "answer_index": ans.get("answer_index"),
            "correct_index": correct_idx,
            "is_correct": is_correct,
        })

    try:
        report = ai_service.evaluate_candidate(
            role=assessment.role,
            types=assessment.types or [],
            code_submissions=enriched_code,
            mcq_answers=enriched_mcq,
            proctoring_data=payload.proctoring_data,
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI evaluation failed: {str(e)}")

    # Override AI composite_score with deterministic point-based calculation
    from app.api.routes.attempts import compute_deterministic_score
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
    attempt.status = "evaluated"
    # Determine pass/fail based on assessment.pass_score and optional section_cutoffs
    try:
        total_score = max(0.0, min(100.0, composite_score or 0))
        pass_threshold = float(assessment.pass_score or 0)
        overall_pass = total_score >= pass_threshold

        # If assessment has section_cutoffs configured, compute per-type percentages
        section_cutoffs = getattr(assessment, "section_cutoffs", None) or {}
        per_type_ok = True
        if section_cutoffs:
            qrs = db.query(Question).filter(Question.assessment_id == assessment.id).all()
            type_totals: dict = {}
            type_earned: dict = {}
            for q in qrs:
                t = q.type
                type_totals[t] = type_totals.get(t, 0) + (q.points or 0)
                type_earned.setdefault(t, 0)

            answers = db.query(CandidateAnswer).filter(CandidateAnswer.attempt_id == attempt.id).all()
            for ans in answers:
                q = ans.question
                if not q:
                    continue
                if ans.is_correct:
                    type_earned[q.type] = type_earned.get(q.type, 0) + (q.points or 0)

            submissions = (
                db.query(CodeSubmission)
                .filter(CodeSubmission.attempt_id == attempt.id)
                .order_by(CodeSubmission.submitted_at.desc())
                .all()
            )
            latest_sub: dict = {}
            for s in submissions:
                latest_sub.setdefault(s.question_id, s)
            for q in qrs:
                if q.id in latest_sub:
                    s = latest_sub[q.id]
                    if s.total_cases and s.total_cases > 0:
                        ratio = float(s.passed_cases or 0) / float(s.total_cases)
                        type_earned[q.type] = type_earned.get(q.type, 0) + (q.points or 0) * ratio

            for t, cutoff in (section_cutoffs or {}).items():
                possible = type_totals.get(t, 0)
                if possible <= 0:
                    continue
                earned = type_earned.get(t, 0)
                pct = (earned / possible) * 100.0 if possible else 0.0
                try:
                    req = float(cutoff)
                except Exception:
                    req = 0.0
                if pct < req:
                    per_type_ok = False
                    break

        attempt.passed = overall_pass and per_type_ok
    except Exception:
        attempt.passed = None
    # Per-question results
    per_question_results = []
    for sub in latest_by_question.values():
        q = db.query(Question).filter(Question.id == sub.question_id).first()
        per_question_results.append({
            "question_id": str(sub.question_id),
            "type": "coding",
            "prompt": q.prompt if q else "N/A",
            "verdict": sub.verdict,
            "passed_cases": sub.passed_cases,
            "total_cases": sub.total_cases,
        })
    for ans in stored_answers:
        q = ans.question
        correct_idx = None
        if q and q.correct_answer is not None:
            try:
                correct_idx = int(q.correct_answer)
            except ValueError:
                pass
        per_question_results.append({
            "question_id": str(ans.question_id),
            "type": q.type if q else "mcq",
            "prompt": q.prompt if q else "N/A",
            "answer_index": ans.answer_index,
            "is_correct": ans.is_correct,
            "correct_index": correct_idx,
        })
    report["per_question_results"] = per_question_results

    if payload.proctoring_data:
        attempt.proctoring_summary = payload.proctoring_data
    db.commit()

    return {
        "attempt_id": str(attempt.id),
        "candidate_id": str(attempt.candidate_id),
        "evaluation_report": report,
    }


@router.post("/adaptive-difficulty")
def adaptive_difficulty(payload: AdaptiveDifficultyRequest):
    """Return next difficulty level based on running score."""
    return {"difficulty": ai_service.next_question_difficulty(payload.score)}

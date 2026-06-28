from __future__ import annotations
from typing import Any, List, Optional
from uuid import UUID
from datetime import date, datetime
from pydantic import BaseModel, EmailStr, Field, field_validator


# ── Auth ────────────────────────────────────────────────────────────────────

class RegisterRequest(BaseModel):
    name: str
    email: EmailStr
    password: str
    role: str  # candidate | recruiter | admin

    @field_validator("password")
    @classmethod
    def password_length(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("Password must be at least 8 characters")
        return v

    @field_validator("role")
    @classmethod
    def valid_role(cls, v: str) -> str:
        if v not in ("candidate", "recruiter", "admin"):
            raise ValueError("Role must be candidate, recruiter, or admin")
        return v


class RegisterResponse(BaseModel):
    message: str
    email: str
    role: str
    recruiter_status: Optional[str] = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user_id: str
    role: str


class LoginResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


class RefreshRequest(BaseModel):
    refresh_token: str


# ── User ────────────────────────────────────────────────────────────────────

class UserOut(BaseModel):
    id: UUID
    name: str
    email: EmailStr
    role: str
    is_active: bool
    is_verified: bool = False
    avatar_url: Optional[str] = None
    last_login: Optional[datetime] = None
    recruiter_status: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True


class UserUpdateRequest(BaseModel):
    full_name: Optional[str] = None
    avatar_url: Optional[str] = None


# ── Assessment ───────────────────────────────────────────────────────────────

class AssessmentCreateRequest(BaseModel):
    title: str
    role: str
    types: List[str]
    duration_minutes: int = 60
    proctoring: bool = True
    adaptive: bool = False
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    pass_score: Optional[int] = 70
    proctoring_options: Optional[dict] = None
    section_cutoffs: Optional[dict] = None

    @field_validator("pass_score")
    @classmethod
    def validate_pass_score(cls, v: Optional[int]) -> Optional[int]:
        if v is None:
            return v
        if not (0 <= int(v) <= 100):
            raise ValueError("pass_score must be between 0 and 100")
        return int(v)

    @field_validator("section_cutoffs", mode="before")
    @classmethod
    def validate_section_cutoffs(cls, v: Optional[dict]) -> Optional[dict]:
        if v is None:
            return None
        if not isinstance(v, dict):
            raise ValueError("section_cutoffs must be an object mapping type->percentage")
        out: dict = {}
        for k, val in v.items():
            try:
                fv = float(val)
            except Exception:
                raise ValueError(f"invalid cutoff for {k}; must be a number")
            if fv < 0 or fv > 100:
                raise ValueError(f"cutoff for {k} must be between 0 and 100")
            out[str(k)] = fv
        return out
    


class AssessmentOut(BaseModel):
    id: UUID
    title: str
    role: str
    types: List[str]
    duration_minutes: int
    proctoring_enabled: bool
    adaptive: bool
    start_date: Optional[date]
    end_date: Optional[date]
    pass_score: int
    proctoring_options: Optional[dict]
    section_cutoffs: Optional[dict]
    status: str
    created_at: datetime

    class Config:
        from_attributes = True


# ── Questions ────────────────────────────────────────────────────────────────

class QuestionOut(BaseModel):
    id: UUID
    type: str
    difficulty: str
    prompt: str
    options: Optional[List[str]] = None
    correct_answer: Optional[str] = None
    test_cases: Optional[List[dict]] = None
    points: int
    order: int

    class Config:
        from_attributes = True


# ── AI Services ──────────────────────────────────────────────────────────────

class GenerateQuestionsRequest(BaseModel):
    role: str
    skills: List[str]
    difficulty: str = "medium"
    difficulties: Optional[dict] = None
    types: List[str]
    count: int = 5
    job_description: Optional[str] = None
    experience_level: Optional[str] = None
    counts: Optional[dict] = None

    @field_validator("counts", mode="before")
    @classmethod
    def validate_counts(cls, v: Optional[dict]) -> Optional[dict]:
        if v is None:
            return None
        if not isinstance(v, dict):
            raise ValueError("counts must be an object mapping type->integer")
        out: dict = {}
        for k, val in v.items():
            try:
                iv = int(val)
            except Exception:
                raise ValueError(f"invalid count for {k}; must be integer")
            if iv < 0:
                iv = 0
            out[str(k)] = iv
        return out


class AdaptiveDifficultyRequest(BaseModel):
    score: float


class EvaluateRequest(BaseModel):
    attempt_id: UUID
    code_submissions: List[dict] = Field(default_factory=list)   # optional override
    mcq_answers: List[dict] = Field(default_factory=list)         # optional override
    proctoring_data: Optional[dict] = None


# ── Code Submission ───────────────────────────────────────────────────────────

class CodeSubmitRequest(BaseModel):
    code: str
    language: str   # python|java|cpp|js|sql
    question_id: UUID
    attempt_id: UUID


class CodeSubmitResponse(BaseModel):
    passed_cases: int
    total_cases: int
    verdict: str
    runtime_ms: Optional[float] = None
    memory_kb: Optional[float] = None
    failed_cases: List[dict] = Field(default_factory=list)


class MCQAnswerItem(BaseModel):
    question_id: UUID
    answer_index: Optional[int] = None
    answer_text: Optional[str] = None


class MCQAnswersSubmitRequest(BaseModel):
    answers: List[MCQAnswerItem]


class MCQAnswerOut(BaseModel):
    question_id: UUID
    answer_index: Optional[int] = None
    answer_text: Optional[str] = None
    is_correct: Optional[bool] = None
    submitted_at: datetime

    class Config:
        from_attributes = True


# ── Proctoring ───────────────────────────────────────────────────────────────

class ProctorEventRequest(BaseModel):
    session_id: UUID   # attempt_id
    event_type: str
    timestamp: datetime
    frame_snapshot: Optional[str] = None  # base64
    metadata: Optional[dict] = None


# ── Reports ──────────────────────────────────────────────────────────────────

class ReportResponse(BaseModel):
    candidate_id: UUID
    attempt_id: UUID
    total_score: Optional[float]
    technical_score: Optional[float]
    behavioral_score: Optional[float]
    evaluation_report: Optional[dict]
    proctoring_summary: Optional[dict]
    submitted_at: Optional[datetime]

    class Config:
        from_attributes = True


# ── Admin ──────────────────────────────────────────────────────────────────────

class RecruiterApprovalRequest(BaseModel):
    recruiter_id: UUID
    action: str  # approve | reject
    reason: Optional[str] = None


class SystemStats(BaseModel):
    total_users: int
    total_recruiters: int
    total_candidates: int
    total_admins: int
    pending_recruiters: int
    total_assessments: int
    total_attempts: int


# ── Forgot / Reset Password ───────────────────────────────────────────────────

class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    email: EmailStr
    reset_token: str
    new_password: str

    @field_validator("new_password")
    @classmethod
    def password_length(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("Password must be at least 8 characters")
        return v


# ── Question CRUD ─────────────────────────────────────────────────────────────

class QuestionUpdateRequest(BaseModel):
    type: Optional[str] = None
    difficulty: Optional[str] = None
    prompt: Optional[str] = None
    options: Optional[List[str]] = None
    correct_answer: Optional[str] = None
    test_cases: Optional[List[dict]] = None
    points: Optional[int] = None


class QuestionCreateRequest(BaseModel):
    type: str
    difficulty: str = "medium"
    prompt: str
    options: Optional[List[str]] = None
    correct_answer: Optional[str] = None
    test_cases: Optional[List[dict]] = None
    points: int = 10


class DuplicateAssessmentResponse(BaseModel):
    id: UUID
    title: str
    status: str
    question_count: int
    message: str


class QuestionBatchRequest(BaseModel):
    questions: List[QuestionCreateRequest]


# ── Code Submissions ──────────────────────────────────────────────────────────

class CodeSubmissionOut(BaseModel):
    id: UUID
    attempt_id: UUID
    question_id: UUID
    language: str
    code: str
    verdict: Optional[str]
    passed_cases: int
    total_cases: int
    runtime_ms: Optional[float]
    memory_kb: Optional[float]
    submitted_at: datetime

    class Config:
        from_attributes = True

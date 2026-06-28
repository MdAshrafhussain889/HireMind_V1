# HireMind AI — Intelligent Assessment Platform

A full-stack technical assessment platform for recruiters and candidates with AI-powered question generation, sandboxed code execution, live proctoring, and automated evaluation.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | **Next.js 14** (App Router) + **React 18** + **TypeScript** + **Tailwind CSS** (dark theme) |
| Backend | **FastAPI** (Python) + **SQLAlchemy 2.0** ORM + **Alembic** migrations |
| Database | **PostgreSQL** |
| Cache/Queue | **Redis** |
| AI | **Groq (llama-3.1-8b-instant)** via OpenAI-compatible API (question generation, evaluation, adaptive difficulty) |
| Code Runner | **Judge0 CE** (self-hosted via Docker, isolated sandbox) |
| Auth | **JWT** (access + refresh tokens) + **Google OAuth** |
| PDF | **ReportLab** |

## Project Structure

```
SmartSkale/
├── hiremind_backend/          # FastAPI service
│   ├── app/
│   │   ├── main.py            # Entry point, CORS, routers, health check
│   │   ├── core/
│   │   │   ├── config.py      # Pydantic settings (env-based config)
│   │   │   ├── database.py    # SQLAlchemy engine + session
│   │   │   ├── security.py    # JWT, password hashing, auth dependencies
│   │   │   └── email.py       # SMTP email sender
│   │   ├── models/user.py     # 7 ORM models
│   │   ├── schemas/schemas.py # Pydantic request/response schemas
│   │   ├── api/routes/
│   │   │   ├── auth.py        # Register, login, OAuth, password reset
│   │   │   ├── assessments.py # Assessment CRUD, questions, duplicate
│   │   │   ├── ai.py          # AI question generation & evaluation
│   │   │   ├── code.py        # Judge0 code submission & execution
│   │   │   ├── attempts.py    # Start/submit attempts, answer submission
│   │   │   ├── proctoring.py  # Proctoring event logging & summaries
│   │   │   ├── reports.py     # Candidate reports (JSON + PDF)
│   │   │   ├── websocket.py   # Live proctoring WebSocket stream
│   │   │   └── admin.py       # Admin operations, recruiter approval
│   │   └── services/
│   │       ├── ai_service.py       # Groq/OpenAI-compatible integration (598 lines)
│   │       └── judge0_service.py   # Judge0 code execution client (586 lines)
│   ├── alembic/versions/     # 8 migration scripts
│   ├── Dockerfile
│   ├── docker-compose.yml     # PostgreSQL + Redis + API
│   ├── docker-compose.judge0.yml  # Self-hosted Judge0 CE
│   └── requirements.txt
├── hiremind_frontend/          # Next.js app
│   ├── src/
│   │   ├── app/               # Routes (App Router)
│   │   │   ├── page.tsx               # Landing page
│   │   │   ├── login/page.tsx         # Login
│   │   │   ├── register/page.tsx      # Registration
│   │   │   ├── auth/callback/         # OAuth callback
│   │   │   ├── recruiter/             # Dashboard, assessments, proctor
│   │   │   ├── candidate/             # Dashboard, attempt, analytics
│   │   │   └── admin/                 # System admin panel
│   │   ├── components/        # RouteGuard, CodeEditor, Navbar, StatusBadge
│   │   ├── hooks/useProctoring.ts # Camera, face detection, devtools blocking
│   │   ├── lib/api.ts         # Typed API client with timeout + auto-refresh (462 lines)
│   │   ├── store/auth.ts      # Zustand auth state
│   │   └── types/index.ts     # Shared TypeScript interfaces
│   ├── tailwind.config.ts
│   └── package.json
└── README.md
```

## Features

### Authentication
- JWT access + refresh token rotation
- Google OAuth (backend + frontend callback)
- Password reset flow (email-based)
- Role-based access: `candidate`, `recruiter`, `admin`
- Recruiter approval workflow (admin must approve)
- Rate-limited login (5 attempts / 5 min)

### Assessment Management (Recruiter)
- Create assessments with title, role, question types, duration
- 7 built-in role templates (Backend, Frontend, Full Stack, Data Analyst/Scientist, DevOps, GenAI)
- AI question generation (MCQ, coding, SQL, aptitude) with per-type counts + difficulty
- Question review screen with edit/delete/regenerate before saving
- Manual question addition
- Publish/archive lifecycle, date windows, pass scores, section cutoffs
- Deep duplicate assessment
- Candidate join link sharing

### Candidate Experience
- Join assessment by UUID
- Timer-based attempt with auto-submit on expiry
- MCQ/aptitude answer selection with auto-save
- Monaco code editor for coding/SQL questions
- Code submission to Judge0 with result feedback
- Previous submission history per question
- Question navigation sidebar with answered/flagged indicators
- Flag/unflag questions for review
- Candidate analytics dashboard (scores, attempt history)

### AI Question Generation (`/api/ai/generate-questions`)
- Parallelized generation across question types via `ThreadPoolExecutor`
- Type-specific prompts (general, coding, MCQ, aptitude) with dedicated system prompts
- MCQ/Aptitude prompts enforce exactly 4 options + valid correct_answer (0-3)
- Aptitude prompt lists allowed topics (Quant/Logical/Verbal) and forbids technical keywords (AI/ML/Programming)
- Post-processing: type normalization, prompt cleanup, strict option validation
- Incomplete questions (missing options/correct_answer) are **dropped**, not saved with placeholders
- Technical keyword & duplicate detection before saving aptitude questions
- `generate-questions` API response includes all fields (`options`, `correct_answer`, etc.)
- Answer verification (AI re-checks MCQ/aptitude correctness)
- Fallback to deterministic scoring if AI fails

### Code Execution (`/api/code/submit`)
- Sandboxed via Judge0 CE (local Docker or remote API)
- Supported languages: Python, Java, C++, C, JavaScript, SQL
- Python function wrapping with numpy/pandas support
- SQL table creation + data injection
- Flexible output comparison (literal, numeric tolerance, structure)
- Test case passthrough with detailed failure reporting

### Proctoring
- **Client-side**: Camera access, face detection (`FaceDetector` API), audio monitoring, tab switch detection, fullscreen enforcement, devtools blocking (keyboard + size detection), copy/paste prevention
- **Server-side**: 9 event types with severity weights, time-decayed risk scoring, base64 snapshot storage
- **WebSocket**: Real-time event broadcasting, event replay on reconnect, heartbeat (30s)
- **Recruiter view**: Live proctoring feed with event timeline and snapshots

### AI Evaluation (`/api/ai/evaluate`)
- Groq structured evaluation (technical score, code quality, behavioral, composite)
- Strengths, improvements, code feedback, risk flags, summary
- Deterministic override: point-based scoring replaces AI composite
- Section cutoff enforcement for per-type pass thresholds
- Auto-triggered on attempt submit

### Reports
- JSON report with scores, evaluation, proctoring summary
- PDF download via ReportLab with score table + AI evaluation

### Admin Panel
- System-wide stats (users, assessments, attempts)
- Pending recruiter approval/rejection
- User management (list, toggle active status)

## Database Models (7 tables)

| Model | Table | Purpose |
|-------|-------|---------|
| `User` | `users` | Auth, roles, recruiter approval, password reset |
| `RefreshToken` | `refresh_tokens` | JWT refresh token storage for rotation |
| `Assessment` | `assessments` | Assessment config, dates, scoring rules |
| `Question` | `questions` | MCQ/coding/SQL/aptitude questions with test cases |
| `AssessmentAttempt` | `assessment_attempts` | Candidate attempt tracking, scores, evaluation |
| `CandidateAnswer` | `candidate_answers` | MCQ/aptitude answers per question |
| `CodeSubmission` | `code_submissions` | Code execution records per attempt |
| `ProctorEvent` | `proctor_events` | Proctoring violation events with snapshots |

## API Overview

| Prefix | Module | Key Endpoints |
|--------|--------|--------------|
| `/api/auth` | Auth | Register, login, refresh, logout, me, forgot/reset password, Google OAuth |
| `/api/assessments` | Assessments | Create, list, get, update status, delete, duplicate, question CRUD, batch save |
| `/api/ai` | AI | Generate questions, evaluate attempt, adaptive difficulty |
| `/api/code` | Code Execution | Submit code, list languages, get submissions |
| `/api/attempts` | Attempts | Start, submit, save answers, my/recruiter attempts, get detail |
| `/api/proctor` | Proctoring | Log event, get session summary |
| `/api/reports` | Reports | Get candidate report (JSON/PDF) |
| `/ws/proctor/{session_id}` | WebSocket | Live proctoring stream |
| `/api/admin` | Admin | System stats, recruiter approval, user management |

## Setup

### Backend

```powershell
cd hiremind_backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Create `.env` (use `.env.example` as template):

```env
DATABASE_URL=postgresql://hiremind:password@localhost:5432/hiremind
JWT_SECRET=your-secret-key-min-32-chars
GROQ_API_KEY=gsk_your-groq-api-key
GROQ_MODEL=llama-3.1-8b-instant
JUDGE0_API_URL=http://127.0.0.1:2358
```

Run migrations and start:

```powershell
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

### Frontend

```powershell
cd hiremind_frontend
npm install
npm run dev    # auto-clears .next cache via predev script
```

### Docker (optional)

```powershell
# Start database + API
docker compose up -d

# Start Judge0 code sandbox
docker compose -f docker-compose.judge0.yml up -d
```

## Changelog (Recent Fixes)

| Date | Change |
|------|--------|
| 2026-06-29 | **Switched AI provider**: OpenAI → OpenRouter → Groq (`llama-3.1-8b-instant`) |
| 2026-06-29 | **Fixed frontend ERR_CONNECTION_REFUSED**: Replaced blocking `next/font/google` with non-blocking CSS `@import` (`font-display: swap`); added `predev` script to auto-clean `.next` cache |
| 2026-06-29 | **Fixed MCQ/Aptitude generation**: Prompt templates now explicitly enforce exactly 4 options + valid `correct_answer` (0-3); incomplete questions are dropped (not saved with placeholders); dedicated aptitude prompt lists allowed topics & forbids technical keywords |
| 2026-06-29 | **Fixed `generate-questions` API response**: Now includes `options`, `correct_answer`, `test_cases`, `points` (was only returning id/type/difficulty/prompt) |
| 2026-06-29 | **Added `correct_answer` to `QuestionOut` schema**: Was missing from Pydantic response model |
| 2026-06-29 | **Added fetch timeout** (45s) to frontend API client — prevents hanging when backend is unreachable |
| 2026-06-29 | **Added 401 error handling** on recruiter dashboard — redirects to login with clear message instead of crashing |
| 2026-06-29 | **Added technical keyword & duplicate validation** for aptitude questions before saving |
| 2026-06-29 | **Switched model**: `mixtral-8x7b-32768` (decommissioned) → `llama-3.3-70b-versatile` → `llama-3.1-8b-instant` (faster, higher rate limits) |

## Known Issues
- Duplicate git repos in backend (`hiremind_backend/.git/` and `hiremind_backend/.git_backup/`)
- CORS is fully permissive (`*`) — tighten for production
- Dev-token auth bypass (`"dev-token"`) skips real auth in development
- Rate limiting is in-memory only (lost on restart)
- No test suite exists
- Proctoring snapshots stored locally on filesystem (S3 not wired despite AWS config)
- Celery installed but no background tasks defined (AI evaluation runs synchronously)
- Redis configured but not actively used for caching

## Environment Variables

| Variable | Default | Required |
|----------|---------|----------|
| `DATABASE_URL` | `postgresql://hiremind:password@localhost:5432/hiremind` | Yes |
| `JWT_SECRET` | `change-me-in-production` | Yes |
| `GROQ_API_KEY` | `""` | Yes (for AI features) |
| `GROQ_MODEL` | `llama-3.1-8b-instant` | No |
| `JUDGE0_API_URL` | `http://127.0.0.1:2358` | Yes (for code execution) |
| `JUDGE0_API_KEY` | `""` | For RapidAPI |
| `REDIS_URL` | `redis://localhost:6379/0` | No |
| `GOOGLE_CLIENT_ID` | `""` | For Google OAuth |
| `GOOGLE_CLIENT_SECRET` | `""` | For Google OAuth |
| `SMTP_HOST` | `""` | For password reset emails |
| `ENVIRONMENT` | `development` | `development` or `production` |
| `FRONTEND_URL` | `http://localhost:3000` | For OAuth redirects |
| `BACKEND_URL` | `http://127.0.0.1:8000` | For OAuth redirects |

## GitHub Repository

```
git remote add origin https://github.com/MdAshrafhussain889/smartskale_assessment.git
```

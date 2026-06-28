import type {
  Assessment,
  AttemptSummary,
  CodeSubmission,
  CodeSubmitResult,
  Question,
  RecruiterAttempt,
  ProctorSummary,
  User,
  UserRole,
} from "@/types";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000";
const FETCH_TIMEOUT = 45000;

async function fetchWithTimeout(url: string, options: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export function apiUrl(path = "") {
  return `${API_URL}${path}`;
}

export function wsUrl(path: string) {
  const base = API_URL.replace(/^http/, "ws");
  return `${base}${path}`;
}

const ERROR_MAP: Record<string, string> = {
  "502": "The server is temporarily unavailable. Please try again.",
  "409": "This resource already exists.",
  "429": "Too many requests. Please wait a moment.",
};

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message ?? ERROR_MAP[String(status)]);
    this.status = status;
  }
}

export function humanError(error: ApiError): string {
  return ERROR_MAP[String(error.status)] ?? error.message;
}

let _refreshPromise: Promise<boolean> | null = null;

async function refreshToken(): Promise<boolean> {
  if (_refreshPromise) return _refreshPromise;
  const { useAuthStore } = await import("@/store/auth");
  _refreshPromise = useAuthStore.getState().refreshAuth();
  try {
    return await _refreshPromise;
  } finally {
    _refreshPromise = null;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetchWithTimeout(`${API_URL}${path}`, { ...options, headers });
  } catch {
    throw new ApiError(0, "Cannot reach server. Make sure the backend is running.");
  }

  if (res.status === 401 && token) {
    const refreshed = await refreshToken();
    if (refreshed) {
      const { useAuthStore } = await import("@/store/auth");
      const newToken = useAuthStore.getState().accessToken;
      if (newToken) {
          headers.Authorization = `Bearer ${newToken}`;
        const retryRes = await fetchWithTimeout(`${API_URL}${path}`, { ...options, headers });
        if (retryRes.ok) {
          if (retryRes.status === 204) return undefined as T;
          return retryRes.json() as Promise<T>;
        }
      }
    }
  }

  if (!res.ok) {
    let detail: unknown = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail ?? body.message ?? JSON.stringify(body);
    } catch {
      // ignore parse errors
    }
    if (typeof detail !== "string") {
      try {
        detail = JSON.stringify(detail);
      } catch {
        detail = String(detail);
      }
    }
    throw new ApiError(res.status, detail as string);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json() as Promise<T>;
}

export const api = {
  // ── Auth ────────────────────────────────────────────────────────────────────
  login(email: string, password: string) {
    return request<{
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
      user: User;
    }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },

  register(name: string, email: string, password: string, role: string) {
    return request<{
      message: string;
      email: string;
      role: string;
      recruiter_status?: string;
    }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password, role }),
    });
  },

  refresh(refreshToken: string) {
    return request<{
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
      user_id: string;
      role: UserRole;
    }>("/api/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  },

  logout(token: string) {
    return request<void>("/api/auth/logout", { method: "POST" }, token);
  },

  getMe(token: string) {
    return request<User>("/api/auth/me", {}, token);
  },

  updateMe(token: string, data: { full_name?: string; avatar_url?: string }) {
    return request<User>("/api/auth/me", { method: "PATCH", body: JSON.stringify(data) }, token);
  },

  // ── Assessments ─────────────────────────────────────────────────────────────
  listAssessments(token: string, status?: string) {
    const q = status ? `?status=${status}` : "";
    return request<Assessment[]>(`/api/assessments/list${q}`, {}, token);
  },

  getAssessment(token: string, id: string) {
    return request<Assessment>(`/api/assessments/${id}`, {}, token);
  },

  getQuestions(token: string, assessmentId: string) {
    return request<Question[]>(`/api/assessments/${assessmentId}/questions`, {}, token);
  },

  createAssessment(
    token: string,
    data: {
      title: string;
      role: string;
      types: string[];
      duration_minutes: number;
      proctoring: boolean;
      adaptive: boolean;
      start_date?: string;
      end_date?: string;
      proctoring_options?: Record<string, boolean>;
      section_cutoffs?: Record<string, number>;
      pass_score?: number;
    },
  ) {
    return request<Assessment>("/api/assessments/create", {
      method: "POST",
      body: JSON.stringify(data),
    }, token);
  },

  updateAssessmentStatus(token: string, id: string, status: string) {
    return request<{ id: string; status: string }>(
      `/api/assessments/${id}/status?status=${status}`,
      { method: "PATCH" },
      token,
    );
  },

  generateQuestions(
    token: string,
    data: {
      role: string;
      skills: string[];
      difficulty: string;
      difficulties?: Record<string, string>;
      types: string[];
      count?: number;
      counts?: Record<string, number>;
      job_description?: string;
      experience_level?: string;
    },
    assessmentId?: string,
  ) {
    const q = assessmentId ? `?assessment_id=${assessmentId}` : "";
    return request<{ generated: number; questions?: unknown[]; partial?: boolean; missing?: string[] }>(
      `/api/ai/generate-questions${q}`,
      { method: "POST", body: JSON.stringify(data) },
      token,
    );
  },

  getAttempt(token: string, attemptId: string) {
    return request<{
      attempt_id: string;
      assessment_id: string;
      status: string;
      remaining_seconds: number;
      started_at: string;
    }>(`/api/attempts/${attemptId}`, {}, token);
  },

  startAttempt(token: string, assessmentId: string) {
    return request<{
      attempt_id: string;
      assessment_id: string;
      duration_minutes: number;
      proctoring_enabled: boolean;
      status: string;
      started_at: string;
      resumed?: boolean;
    }>(`/api/attempts/start/${assessmentId}`, { method: "POST" }, token);
  },

  submitAnswers(
    token: string,
    attemptId: string,
    answers: { question_id: string; answer_index?: number; answer_text?: string }[],
  ) {
    return request(`/api/attempts/${attemptId}/answers`, {
      method: "POST",
      body: JSON.stringify({ answers }),
    }, token);
  },

  submitCode(
    token: string,
    data: {
      code: string;
      language: string;
      question_id: string;
      attempt_id: string;
    },
  ) {
    return request<CodeSubmitResult>("/api/code/submit", {
      method: "POST",
      body: JSON.stringify(data),
    }, token);
  },

  submitAttempt(token: string, attemptId: string) {
    return request<{ attempt_id: string; status: string; submitted_at: string }>(
      `/api/attempts/${attemptId}/submit`,
      { method: "POST" },
      token,
    );
  },

  myAttempts(token: string) {
    return request<AttemptSummary[]>("/api/attempts/my", {}, token);
  },

  recruiterAttempts(token: string, assessmentId?: string) {
    const q = assessmentId ? `?assessment_id=${assessmentId}` : "";
    return request<RecruiterAttempt[]>(`/api/attempts/recruiter/all${q}`, {}, token);
  },

  evaluateAttempt(token: string, attemptId: string) {
    return request<{ attempt_id: string; evaluation_report: Record<string, unknown> }>(
      "/api/ai/evaluate",
      {
        method: "POST",
        body: JSON.stringify({ attempt_id: attemptId }),
      },
      token,
    );
  },

  adaptiveDifficulty(token: string, score: number) {
    return request<{ difficulty: string }>(`/api/ai/adaptive-difficulty`, {
      method: "POST",
      body: JSON.stringify({ score }),
    }, token);
  },

  logProctorEvent(
    token: string,
    data: {
      session_id: string;
      event_type: string;
      timestamp: string;
      metadata?: Record<string, unknown>;
      frame_snapshot?: string;
    },
  ) {
    return request("/api/proctor/event", {
      method: "POST",
      body: JSON.stringify(data),
    }, token);
  },

  getReport(token: string, candidateId: string, format: "json" | "pdf" = "json") {
    if (format === "pdf") {
      return fetchWithTimeout(`${API_URL}/api/reports/${candidateId}?format=pdf`, {
        headers: { Authorization: `Bearer ${token}` },
      });
    }
    return request(`/api/reports/${candidateId}?format=json`, {}, token);
  },

  getProctorSummary(token: string, attemptId: string) {
    return request<ProctorSummary>(`/api/proctor/session/${attemptId}/summary`, {}, token);
  },

  duplicateAssessment(token: string, assessmentId: string) {
    return request<Assessment>(`/api/assessments/${assessmentId}/duplicate`, {
      method: "POST",
    }, token);
  },

  deleteAssessment(token: string, assessmentId: string) {
    return request<void>(`/api/assessments/${assessmentId}`, {
      method: "DELETE",
    }, token);
  },

  addQuestion(token: string, assessmentId: string, data: {
    type: string;
    difficulty?: string;
    prompt: string;
    options?: string[] | null;
    correct_answer?: string | null;
    test_cases?: { input?: string; expected_output?: string }[] | null;
    points?: number;
  }) {
    return request<Question>(`/api/assessments/${assessmentId}/questions`, {
      method: "POST",
      body: JSON.stringify(data),
    }, token);
  },

  updateQuestion(token: string, assessmentId: string, questionId: string, data: {
    type?: string;
    difficulty?: string;
    prompt?: string;
    options?: string[] | null;
    correct_answer?: string | null;
    test_cases?: { input?: string; expected_output?: string }[] | null;
    points?: number;
  }) {
    return request<Question>(`/api/assessments/${assessmentId}/questions/${questionId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }, token);
  },

  deleteQuestion(token: string, assessmentId: string, questionId: string) {
    return request<void>(`/api/assessments/${assessmentId}/questions/${questionId}`, {
      method: "DELETE",
    }, token);
  },

  batchSaveQuestions(token: string, assessmentId: string, questions: {
    type: string;
    difficulty?: string;
    prompt: string;
    options?: string[] | null;
    correct_answer?: string | null;
    test_cases?: { input?: string; expected_output?: string }[] | null;
    points?: number;
  }[]) {
    return request<{ saved: number; questions: Question[] }>(
      `/api/assessments/${assessmentId}/questions/batch`,
      { method: "POST", body: JSON.stringify({ questions }) },
      token,
    );
  },

  // ── Admin ────────────────────────────────────────────────────────────────────
  adminStats(token: string) {
    return request<{
      total_users: number;
      total_recruiters: number;
      total_candidates: number;
      total_admins: number;
      pending_recruiters: number;
      total_assessments: number;
      total_attempts: number;
    }>("/api/admin/stats", {}, token);
  },

  adminPendingRecruiters(token: string) {
    return request<User[]>("/api/admin/recruiters/pending", {}, token);
  },

  adminApproveRecruiter(token: string, recruiterId: string, action: string) {
    return request<User>("/api/admin/recruiters/approve", {
      method: "POST",
      body: JSON.stringify({ recruiter_id: recruiterId, action }),
    }, token);
  },

  adminListUsers(token: string) {
    return request<User[]>("/api/admin/users", {}, token);
  },

  adminToggleUserStatus(token: string, userId: string) {
    return request<{ id: string; is_active: boolean }>(
      `/api/admin/users/${userId}/toggle-status`,
      { method: "PATCH" },
      token,
    );
  },

  codeLanguages() {
    return request<{ languages: string[] }>("/api/code/languages");
  },

  getCodeSubmissions(token: string, attemptId: string, questionId: string) {
    return request<CodeSubmission[]>(
      `/api/code/submissions/${attemptId}/${questionId}`,
      {},
      token,
    );
  },
};

"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProctoringState } from "@/hooks/useProctoring";
import { CodeEditor } from "@/components/CodeEditor";
import { LoadingSkeleton } from "@/components/LoadingSkeleton";
import { StatusBadge } from "@/components/StatusBadge";
import { useProctoring } from "@/hooks/useProctoring";
import { api, ApiError } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import type { Assessment, CodeSubmission, CodeSubmitResult, Question } from "@/types";

const ProctorPanel = memo(function ProctorPanel({
  videoRef,
  state,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  state: ProctoringState;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs uppercase tracking-wider text-muted">Proctoring</p>
        <div className="flex items-center gap-2">
          {state.audioLevel > 0.2 && <span className="text-xxs text-gold">Audio</span>}
          <span className={`h-3 w-3 rounded-full ${state.proctoringActive ? "bg-green shadow-[0_0_8px_rgba(0,229,160,0.6)]" : "bg-red shadow-[0_0_8px_rgba(255,78,106,0.6)]"}`} />
        </div>
      </div>
      <video ref={videoRef} muted playsInline className="mt-3 aspect-video w-full rounded border border-border bg-bg object-cover" />
      <div className="mt-3 space-y-1 text-xs text-muted">
        <p>Face: {state.faceCount === null ? "checking" : state.faceCount}</p>
        <p>Detector: {state.detectorReady ? "active" : "fallback"}</p>
        <p>Eye signal: {state.eyeSignal}</p>
        {state.fullscreenExitCount > 0 && (
          <p className="text-gold">Fullscreen exits: {state.fullscreenExitCount}{state.fullscreenExitCount >= 3 && " — flagged"}</p>
        )}
        {state.error && <p className="text-gold">{state.error}</p>}
      </div>
    </div>
  );
});

const SAVE_INTERVAL_MS = 30_000;
const FLAGGED_KEY = "smartskale_flagged_";

export default function AttemptView() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const searchParams = useSearchParams();
  const assessmentId = searchParams.get("assessmentId") ?? "";
  const router = useRouter();
  const token = useAuthStore((s) => s.accessToken)!;

  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [codeByQuestion, setCodeByQuestion] = useState<Record<string, string>>({});
  const [codeLang, setCodeLang] = useState("python");
  const [codeResults, setCodeResults] = useState<Record<string, CodeSubmitResult>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [runningCode, setRunningCode] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "">("");
  const [showSubmitModal, setShowSubmitModal] = useState(false);

  const [dirtyAnswers, setDirtyAnswers] = useState<Set<string>>(new Set());
  const [flagged, setFlagged] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      const raw = sessionStorage.getItem(FLAGGED_KEY + attemptId);
      return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch {
      return new Set();
    }
  });

  const [codeSubmissions, setCodeSubmissions] = useState<Record<string, CodeSubmission[]>>({});
  const [showSubmissions, setShowSubmissions] = useState<Record<string, boolean>>({});

  const dirtyRef = useRef(dirtyAnswers);
  dirtyRef.current = dirtyAnswers;

  const [fullscreenEntered, setFullscreenEntered] = useState(false);

  const { videoRef, state: proctorState, requestFullscreen } = useProctoring(
    assessment?.proctoring_enabled ?? false,
    attemptId,
    token,
  );

  useEffect(() => {
    sessionStorage.setItem(FLAGGED_KEY + attemptId, JSON.stringify(Array.from(flagged)));
  }, [flagged, attemptId]);

  useEffect(() => {
    if (!assessmentId) {
      setError("Missing assessment ID");
      setLoading(false);
      return;
    }

    async function load() {
      try {
        const [a, q, attemptInfo] = await Promise.all([
          api.getAssessment(token, assessmentId),
          api.getQuestions(token, assessmentId),
          api.getAttempt(token, attemptId),
        ]);
        setAssessment(a);
        const sorted = q.sort((x, y) => x.order - y.order);
        setQuestions(sorted);
        if (a.adaptive) {
          try {
            const resp = await api.adaptiveDifficulty(token, 0);
            const desired = resp.difficulty;
            const idx = sorted.findIndex((qq) => qq.difficulty === desired);
            if (idx >= 0) setActiveIndex(idx);
          } catch {
            // ignore adaptive errors and fall back to first question
          }
        }
        setSecondsLeft(attemptInfo.remaining_seconds);

        const initialCode: Record<string, string> = {};
        q.forEach((question) => {
          if (question.type === "coding" || question.type === "sql") {
            initialCode[question.id] =
              question.type === "sql"
                ? "-- Write your SQL query here\nSELECT 1;"
                : "# Write your solution here\n";
          }
        });
        setCodeByQuestion(initialCode);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Failed to load assessment");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [token, assessmentId]);

  useEffect(() => {
    if (secondsLeft === null || done || secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s !== null && s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsLeft, done]);

  const batchSaveDirty = useCallback(async () => {
    const dirty = dirtyRef.current;
    if (dirty.size === 0) return;
    setSaveStatus("saving");
    const items = questions
      .filter((q) => (q.type === "mcq" || q.type === "aptitude") && dirty.has(q.id) && answers[q.id] !== undefined)
      .map((q) => ({
        question_id: q.id,
        answer_index: answers[q.id],
      }));
    if (items.length === 0) {
      setSaveStatus("");
      return;
    }
    try {
      await api.submitAnswers(token, attemptId, items);
      setDirtyAnswers(new Set());
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus(""), 2000);
    } catch {
      setSaveStatus("");
    }
  }, [answers, attemptId, questions, token]);

  useEffect(() => {
    const interval = setInterval(() => {
      batchSaveDirty();
    }, SAVE_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      batchSaveDirty();
    };
  }, [batchSaveDirty]);

  const handleFinalSubmit = useCallback(async () => {
    setShowSubmitModal(false);
    setSubmitting(true);
    setError("");
    try {
      await batchSaveDirty();
      const mcqItems = questions
        .filter((q) => (q.type === "mcq" || q.type === "aptitude") && answers[q.id] !== undefined)
        .map((q) => ({
          question_id: q.id,
          answer_index: answers[q.id],
        }));

      if (mcqItems.length > 0) {
        await api.submitAnswers(token, attemptId, mcqItems);
      }

      await api.submitAttempt(token, attemptId);
      setDone(true);
      router.push("/candidate");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Submit failed");
    } finally {
      setSubmitting(false);
    }
  }, [answers, attemptId, batchSaveDirty, questions, router, token]);

  useEffect(() => {
    if (secondsLeft === 0 && !done && !submitting) {
      handleFinalSubmit();
    }
  }, [secondsLeft, done, submitting, handleFinalSubmit]);

  const activeQuestion = questions[activeIndex];
  const timerLabel = useMemo(() => {
    if (secondsLeft === null) return "--:--";
    const m = Math.floor(secondsLeft / 60);
    const s = secondsLeft % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  }, [secondsLeft]);

  async function saveMcqAnswer(questionId: string, index: number) {
    setAnswers((prev) => ({ ...prev, [questionId]: index }));
    setDirtyAnswers((prev) => new Set(prev).add(questionId));
    try {
      await api.submitAnswers(token, attemptId, [
        { question_id: questionId, answer_index: index },
      ]);
      setDirtyAnswers((prev) => {
        const next = new Set(prev);
        next.delete(questionId);
        return next;
      });
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus(""), 2000);
    } catch {
      // saved locally; will batch on final submit or periodic save
    }
  }

  async function runCode(question: Question) {
    const code = codeByQuestion[question.id] ?? "";
    setRunningCode(true);
    setError("");
    try {
      const lang = question.type === "sql" ? "sql" : codeLang;
      const result = await api.submitCode(token, {
        code,
        language: lang,
        question_id: question.id,
        attempt_id: attemptId,
      });
      setCodeResults((prev) => ({ ...prev, [question.id]: result }));
      const subs = await api.getCodeSubmissions(token, attemptId, question.id);
      setCodeSubmissions((prev) => ({ ...prev, [question.id]: subs }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Code execution failed");
    } finally {
      setRunningCode(false);
    }
  }

  async function loadCodeSubmissions(questionId: string) {
    if (codeSubmissions[questionId]) return;
    try {
      const subs = await api.getCodeSubmissions(token, attemptId, questionId);
      setCodeSubmissions((prev) => ({ ...prev, [questionId]: subs }));
    } catch {
      // silently fail
    }
  }

  async function getNextAdaptiveIndex() {
    const runs = Object.entries(codeResults || {});
    if (runs.length === 0) return Math.min(activeIndex + 1, questions.length - 1);
    let totalRatio = 0;
    let count = 0;
    for (const [, r] of runs) {
      if (r.total_cases && r.total_cases > 0) {
        totalRatio += (r.passed_cases || 0) / r.total_cases;
        count += 1;
      }
    }
    const avg = count > 0 ? (totalRatio / count) * 100.0 : 0;
    try {
      const resp = await api.adaptiveDifficulty(token, avg);
      const desired = resp.difficulty;
      const seen = new Set<string>([...Object.keys(answers), ...Object.keys(codeResults)]);
      const idx = questions.findIndex((q) => !seen.has(q.id) && q.difficulty === desired);
      if (idx >= 0) return idx;
    } catch {
      // fall through
    }
    return Math.min(activeIndex + 1, questions.length - 1);
  }

  function isAnswered(q: Question): boolean {
    if (q.type === "mcq" || q.type === "aptitude") {
      return answers[q.id] !== undefined;
    }
    if (q.type === "coding" || q.type === "sql") {
      if (codeResults[q.id]) return true;
      const code = codeByQuestion[q.id] ?? "";
      const trimmed = code.trim();
      if (!trimmed) return false;
      const defaults = ["# Write your solution here", "-- Write your SQL query here", "SELECT 1;"];
      return trimmed.length > 3 && !defaults.some((d) => trimmed === d || trimmed.startsWith(d));
    }
    return false;
  }

  const answeredCount = questions.filter(isAnswered).length;
  const flaggedCount = flagged.size;
  const totalCount = questions.length;

  function toggleFlag(questionId: string) {
    setFlagged((prev) => {
      const next = new Set(prev);
      if (next.has(questionId)) {
        next.delete(questionId);
      } else {
        next.add(questionId);
      }
      return next;
    });
  }

  function questionDot(q: Question) {
    if (flagged.has(q.id)) return "bg-yellow";
    if (isAnswered(q)) return "bg-green";
    return "bg-gray";
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <LoadingSkeleton variant="card" />
        <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
          <LoadingSkeleton variant="list" />
          <LoadingSkeleton variant="card" />
        </div>
      </div>
    );
  }

  if (error && !assessment) {
    return <p className="text-red">{error}</p>;
  }

  if (done) {
    return (
      <div className="card-panel mx-auto max-w-lg text-center">
        <h1 className="font-sans text-2xl font-extrabold text-green">Submitted!</h1>
        <p className="mt-2 text-sm text-muted">Your attempt has been recorded.</p>
      </div>
    );
  }

  if (assessment?.proctoring_enabled && !fullscreenEntered) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="card-panel mx-auto max-w-md text-center">
          <h1 className="font-sans text-xl font-extrabold">{assessment?.title}</h1>
          <p className="mt-2 text-sm text-muted">{assessment?.role}</p>
          <div className="mt-6 rounded-lg border border-gold/30 bg-gold/5 p-4 text-left text-sm text-muted">
            <p className="font-semibold text-gold">Proctored Assessment</p>
            <ul className="mt-2 list-inside list-disc space-y-1 text-xs">
              <li>This assessment uses fullscreen mode with webcam monitoring.</li>
              <li>Exiting fullscreen multiple times may flag your attempt.</li>
              <li>Ensure your camera is enabled and your face is visible.</li>
            </ul>
          </div>
          <button
            type="button"
            className="btn-primary mt-6"
            onClick={() => {
              requestFullscreen();
              setFullscreenEntered(true);
            }}
          >
            Enter Fullscreen & Start
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="card-panel flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-sans text-xl font-extrabold">{assessment?.title}</h1>
          <p className="text-sm text-muted">{assessment?.role}</p>
        </div>
        <div className="flex items-center gap-4">
          {saveStatus === "saving" && (
            <span className="text-xs text-muted">Saving...</span>
          )}
          {saveStatus === "saved" && (
            <span className="text-xs text-green">Saved</span>
          )}
          {assessment?.proctoring_enabled && (
            <span className="badge border border-red/30 bg-red/10 text-red">
              Proctored
            </span>
          )}
          <div className="text-right">
            <p className="text-xs text-muted">Time left</p>
            <p className={`font-sans text-2xl font-extrabold ${secondsLeft !== null && secondsLeft < 300 ? "text-red" : "text-accent"}`}>
              {timerLabel}
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <aside className="card-panel h-fit space-y-4">
          <p className="text-xs uppercase tracking-wider text-muted">Questions</p>
          <ul className="mt-3 space-y-2">
            {questions.map((q, i) => (
              <li key={q.id}>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveIndex(i)}
                    className={`flex-1 rounded-lg border px-3 py-2 text-left text-sm transition ${
                      i === activeIndex
                        ? "border-accent bg-accent/10 text-accent"
                        : "border-border text-muted hover:border-accent/30"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`inline-block h-2 w-2 rounded-full ${questionDot(q)}`}
                      />
                      Q{i + 1} · {q.type}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleFlag(q.id)}
                    className={`rounded p-1.5 text-xs transition ${
                      flagged.has(q.id)
                        ? "text-yellow hover:text-yellow/80"
                        : "text-muted hover:text-yellow"
                    }`}
                    title={flagged.has(q.id) ? "Unflag" : "Flag for review"}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4">
                      <path fillRule="evenodd" d="M3 2.25a.75.75 0 01.75.75v17.25a.75.75 0 01-1.5 0V3a.75.75 0 01.75-.75zM15.75 5.25a3 3 0 013 3v3a3 3 0 01-3 3h-3.75v6.75a.75.75 0 01-1.5 0V5.25h5.25z" clipRule="evenodd" />
                    </svg>
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {assessment?.proctoring_enabled && (
            <ProctorPanel videoRef={videoRef} state={proctorState} />
          )}
        </aside>

        <section className="card-panel">
          {activeQuestion ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={activeQuestion.type} />
                <span className="text-xs text-muted">{activeQuestion.points} points</span>
                {flagged.has(activeQuestion.id) && (
                  <span className="text-xs text-yellow">Flagged for review</span>
                )}
              </div>
              <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed">
                {activeQuestion.prompt}
              </p>

              {(activeQuestion.type === "mcq" || activeQuestion.type === "aptitude") &&
                activeQuestion.options && (
                  <div className="mt-6 space-y-2">
                    {activeQuestion.options.map((opt, idx) => (
                      <label
                        key={idx}
                        className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 transition ${
                          answers[activeQuestion.id] === idx
                            ? "border-accent bg-accent/10"
                            : "border-border hover:border-accent/30"
                        }`}
                      >
                        <input
                          type="radio"
                          name={activeQuestion.id}
                          checked={answers[activeQuestion.id] === idx}
                          onChange={() => saveMcqAnswer(activeQuestion.id, idx)}
                        />
                        <span className="text-sm">{opt}</span>
                      </label>
                    ))}
                  </div>
                )}

              {(activeQuestion.type === "coding" || activeQuestion.type === "sql") && (
                <div className="mt-6 space-y-4">
                  {activeQuestion.type === "coding" && (
                    <div className="flex items-center gap-2">
                      <label className="text-xs text-muted">Language</label>
                      <select
                        className="input-field max-w-[160px]"
                        value={codeLang}
                        onChange={(e) => setCodeLang(e.target.value)}
                      >
                        {["python", "java", "cpp", "js"].map((l) => (
                          <option key={l} value={l}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <CodeEditor
                    language={activeQuestion.type === "sql" ? "sql" : codeLang}
                    value={codeByQuestion[activeQuestion.id] ?? ""}
                    onChange={(v) =>
                      setCodeByQuestion((prev) => ({ ...prev, [activeQuestion.id]: v }))
                    }
                  />
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={runningCode}
                    onClick={() => runCode(activeQuestion)}
                  >
                    {runningCode ? "Running..." : "Run & Submit Code"}
                  </button>
                  {codeResults[activeQuestion.id] && (
                    <div className="rounded-lg border border-border bg-surface p-4 text-sm">
                      <p>
                        Verdict:{" "}
                        <span className="text-accent">
                          {codeResults[activeQuestion.id].verdict}
                        </span>
                      </p>
                      <p className="text-muted">
                        Passed {codeResults[activeQuestion.id].passed_cases}/
                        {codeResults[activeQuestion.id].total_cases} test cases
                      </p>
                    </div>
                  )}

                  <div className="rounded-lg border border-border">
                    <button
                      type="button"
                      className="flex w-full items-center justify-between px-4 py-2 text-xs uppercase tracking-wider text-muted transition hover:bg-surface"
                      onClick={() => {
                        loadCodeSubmissions(activeQuestion.id);
                        setShowSubmissions((prev) => ({
                          ...prev,
                          [activeQuestion.id]: !prev[activeQuestion.id],
                        }));
                      }}
                    >
                      <span>Previous Submissions</span>
                      <svg
                        className={`h-4 w-4 transition ${showSubmissions[activeQuestion.id] ? "rotate-180" : ""}`}
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                      >
                        <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
                      </svg>
                    </button>
                    {showSubmissions[activeQuestion.id] && (
                      <div className="border-t border-border p-3 space-y-2 max-h-48 overflow-y-auto">
                        {codeSubmissions[activeQuestion.id]?.length > 0 ? (
                          codeSubmissions[activeQuestion.id].map((sub) => (
                            <div
                              key={sub.id}
                              className="rounded border border-border bg-surface p-2 text-xs"
                            >
                              <div className="flex items-center justify-between">
                                <span className={sub.verdict === "Accepted" ? "text-green" : "text-red"}>
                                  {sub.verdict}
                                </span>
                                <span className="text-muted">
                                  {new Date(sub.submitted_at).toLocaleTimeString()}
                                </span>
                              </div>
                              <p className="text-muted">
                                Passed {sub.passed_cases}/{sub.total_cases} tests
                                {sub.runtime_ms != null && ` · ${sub.runtime_ms}ms`}
                                {sub.memory_kb != null && ` · ${(sub.memory_kb / 1024).toFixed(1)}MB`}
                              </p>
                            </div>
                          ))
                        ) : (
                          <p className="text-xs text-muted">No previous submissions.</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="text-muted">No questions in this assessment.</p>
          )}

          {error && <p className="mt-4 text-sm text-red">{error}</p>}

          <div className="mt-8 flex flex-wrap justify-between gap-3 border-t border-border pt-6">
            <button
              type="button"
              className="btn-secondary"
              disabled={activeIndex === 0}
              onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
            >
              Previous
            </button>
            <div className="flex gap-2">
              {activeIndex < questions.length - 1 ? (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={async () => {
                    if (assessment?.adaptive) {
                      setActiveIndex(await getNextAdaptiveIndex());
                    } else {
                      setActiveIndex((i) => i + 1);
                    }
                  }}
                >
                  Next
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={submitting}
                  onClick={() => {
                    console.log("=== SUBMIT MODAL DEBUG ===");
                    console.log("Total questions:", questions.length);
                    const mcqCount = questions.filter((q) => (q.type === "mcq" || q.type === "aptitude") && answers[q.id] !== undefined).length;
                    const codeResultCount = questions.filter((q) => (q.type === "coding" || q.type === "sql") && codeResults[q.id] !== undefined).length;
                    const codeTypeCount = questions.filter((q) => q.type === "coding" || q.type === "sql").length;
                    console.log("Answered MCQs:", mcqCount, "of", questions.filter((q) => q.type === "mcq" || q.type === "aptitude").length);
                    console.log("Coding/SQL with result:", codeResultCount, "of", codeTypeCount);
                    console.log("Answers state keys:", Object.keys(answers));
                    console.log("Code results keys:", Object.keys(codeResults));
                    console.log("Final answeredCount:", answeredCount, "of", totalCount);
                    setShowSubmitModal(true);
                  }}
                >
                  {submitting ? "Submitting..." : "Submit Assessment"}
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      {showSubmitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="card-panel mx-4 w-full max-w-md">
            <h2 className="font-sans text-lg font-extrabold">Submit Assessment?</h2>
            <div className="mt-4 space-y-2 text-sm text-muted">
              <p>Answered: {answeredCount}/{totalCount}</p>
              <p>Flagged for review: {flaggedCount}</p>
            </div>
            <p className="mt-3 text-xs text-gold">
              You cannot change your answers after submission.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowSubmitModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={handleFinalSubmit}
              >
                Yes, Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

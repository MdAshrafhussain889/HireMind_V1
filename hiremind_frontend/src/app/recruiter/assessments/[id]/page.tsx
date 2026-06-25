"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LoadingSkeleton, Spinner } from "@/components/LoadingSkeleton";
import { StatusBadge } from "@/components/StatusBadge";
import { api, ApiError } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import type { Assessment, Question } from "@/types";

const QUESTION_TYPES = ["mcq", "coding", "sql", "aptitude"];
const DIFFICULTIES = ["easy", "medium", "hard"];

export default function AssessmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const token = useAuthStore((s) => s.accessToken)!;
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState("");
  const [error, setError] = useState("");

  const [showPubConfirm, setShowPubConfirm] = useState(false);
  const [showDelAssess, setShowDelAssess] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [deletingAssess, setDeletingAssess] = useState(false);
  const [regeneratingType, setRegeneratingType] = useState<string | null>(null);

  const [editQuestion, setEditQuestion] = useState<Question | null>(null);
  const [editForm, setEditForm] = useState<Record<string, any>>({});
  const [deleteQuestionId, setDeleteQuestionId] = useState<string | null>(null);
  const [showAddQuestion, setShowAddQuestion] = useState(false);

  const joinUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/candidate/join/${id}`
      : `/candidate/join/${id}`;

  useEffect(() => {
    loadData();
  }, [token, id]);

  async function loadData() {
    try {
      const [a, q] = await Promise.all([
        api.getAssessment(token, id),
        api.getQuestions(token, id),
      ]);
      setAssessment(a);
      setQuestions(q);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }

  async function setStatus(status: string) {
    setActionMsg("");
    setError("");
    try {
      await api.updateAssessmentStatus(token, id, status);
      setAssessment((prev) =>
        prev ? { ...prev, status: status as Assessment["status"] } : prev,
      );
      setActionMsg(`Assessment marked as ${status}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Update failed");
    }
  }

  async function confirmPublish() {
    setPublishing(true);
    await setStatus("active");
    setShowPubConfirm(false);
    setPublishing(false);
  }

  async function confirmDeleteAssessment() {
    setDeletingAssess(true);
    setError("");
    try {
      await api.deleteAssessment(token, id);
      router.push("/recruiter");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Delete failed");
      setDeletingAssess(false);
      setShowDelAssess(false);
    }
  }

  async function handleRegenerateType(type: string) {
    if (!assessment) return;
    setRegeneratingType(type);
    setError("");
    try {
      const result = await api.generateQuestions(token, {
        role: assessment.role,
        skills: [],
        difficulty: "medium",
        types: [type],
        counts: { [type]: 1 },
      }, id);
      await loadData();
      setActionMsg(`Regenerated ${type} questions`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Failed to regenerate ${type}`);
    } finally {
      setRegeneratingType(null);
    }
  }

  function handleEditStart(q: Question) {
    setEditQuestion(q);
    setEditForm({ ...q, correct_answer: q.correct_answer ?? "" });
  }

  async function handleEditSave() {
    if (!editQuestion) return;
    setError("");
    try {
      await api.updateQuestion(token, id, editQuestion.id, editForm);
      setQuestions((prev) =>
        prev.map((q) => (q.id === editQuestion.id ? { ...q, ...editForm } as Question : q)),
      );
      setEditQuestion(null);
      setEditForm({});
      setActionMsg("Question updated");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update question");
    }
  }

  async function handleDeleteQuestion(qId: string) {
    setError("");
    try {
      await api.deleteQuestion(token, id, qId);
      setQuestions((prev) => prev.filter((q) => q.id !== qId));
      setDeleteQuestionId(null);
      setActionMsg("Question deleted");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete question");
    }
  }

  async function handleDuplicate() {
    setError("");
    try {
      await api.duplicateAssessment(token, id);
      await loadData();
      setActionMsg("Assessment duplicated");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Duplicate failed");
    }
  }

  if (loading)
    return (
      <div className="space-y-6">
        <div className="h-4 w-16 rounded bg-surface animate-pulse" />
        <LoadingSkeleton variant="card" />
        <LoadingSkeleton variant="card" />
      </div>
    );
  if (!assessment)
    return <p className="text-red">{error || "Not found"}</p>;

  const renderCutoffs = () => {
    if (!assessment.section_cutoffs) return "Not configured";
    const entries = Object.entries(assessment.section_cutoffs).filter(([, v]) => v > 0);
    if (entries.length === 0) return "Not configured";
    return (
      <div className="flex flex-wrap gap-1">
        {entries.map(([type, pct]) => (
          <span key={type} className="badge border border-accent/30 bg-accent/5 text-accent text-xs">
            {type}: {pct}%
          </span>
        ))}
      </div>
    );
  };

  const renderModal = (
    visible: boolean,
    title: string,
    message: string,
    confirmLabel: string,
    onConfirm: () => void,
    onCancel: () => void,
    loading: boolean,
    danger = false,
  ) => {
    if (!visible) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
        <div className="card-panel mx-4 w-full max-w-md">
          <h3 className="font-sans text-lg font-bold">{title}</h3>
          <p className="mt-2 text-sm text-muted">{message}</p>
          <div className="mt-6 flex justify-end gap-3">
            <button type="button" className="btn-secondary" onClick={onCancel} disabled={loading}>Cancel</button>
            <button type="button" className={danger ? "btn-danger" : "btn-primary"} onClick={onConfirm} disabled={loading}>
              {loading ? "Processing..." : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const groupedQuestions = questions.reduce<Record<string, Question[]>>((acc, q) => {
    (acc[q.type] ??= []).push(q);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      {renderModal(showPubConfirm, "Publish Assessment",
        "Are you sure you want to publish this assessment? Candidates will be able to join and take it.",
        "Publish", confirmPublish, () => setShowPubConfirm(false), publishing)}
      {renderModal(showDelAssess, "Delete Assessment",
        "Are you sure you want to delete this assessment? This action cannot be undone.",
        "Delete", confirmDeleteAssessment, () => setShowDelAssess(false), deletingAssess, true)}
      {renderModal(deleteQuestionId !== null, "Delete Question",
        "Are you sure you want to delete this question? This cannot be undone.",
        "Delete", () => handleDeleteQuestion(deleteQuestionId!), () => setDeleteQuestionId(null), false, true)}

      {editQuestion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="card-panel mx-4 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <h3 className="font-sans text-lg font-bold">Edit Question</h3>
            <div className="mt-4 space-y-3">
              <div className="flex gap-3">
                <div className="flex-1">
                  <label className="mb-1 block text-xs text-muted">Type</label>
                  <select className="input-field" value={editForm.type ?? editQuestion.type}
                    onChange={(e) => setEditForm({ ...editForm, type: e.target.value })}>
                    {QUESTION_TYPES.map((t) => <option key={t}>{t}</option>)}
                  </select>
                </div>
                <div className="w-32">
                  <label className="mb-1 block text-xs text-muted">Difficulty</label>
                  <select className="input-field" value={editForm.difficulty ?? editQuestion.difficulty}
                    onChange={(e) => setEditForm({ ...editForm, difficulty: e.target.value })}>
                    {DIFFICULTIES.map((d) => <option key={d}>{d}</option>)}
                  </select>
                </div>
                <div className="w-24">
                  <label className="mb-1 block text-xs text-muted">Points</label>
                  <input className="input-field" type="number" min={1}
                    value={editForm.points ?? editQuestion.points}
                    onChange={(e) => setEditForm({ ...editForm, points: Number(e.target.value) })} />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted">Prompt</label>
                <textarea className="input-field min-h-[120px]" value={editForm.prompt ?? editQuestion.prompt}
                  onChange={(e) => setEditForm({ ...editForm, prompt: e.target.value })} />
              </div>
              {(editForm.type ?? editQuestion.type) === "mcq" || (editForm.type ?? editQuestion.type) === "aptitude" ? (
                <div>
                  <label className="mb-1 block text-xs text-muted">Options</label>
                  {((editForm.options ?? editQuestion.options) ?? []).slice(0, 4).map((opt: string, i: number) => (
                    <div key={i} className="mb-1 flex items-center gap-2">
                      <span className="text-xs text-muted w-5">{String.fromCharCode(65 + i)}.</span>
                      <input className="input-field flex-1" value={opt}
                        onChange={(e) => {
                          const opts = [...((editForm.options ?? editQuestion.options) ?? [])];
                          opts[i] = e.target.value;
                          setEditForm({ ...editForm, options: opts });
                        }} />
                      <input type="radio" name="edit-correct"
                        checked={Number(editForm.correct_answer ?? editQuestion.correct_answer) === i}
                        onChange={() => setEditForm({ ...editForm, correct_answer: String(i) })} title="Correct" />
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" className="btn-secondary" onClick={() => setEditQuestion(null)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={handleEditSave}>Save</button>
            </div>
          </div>
        </div>
      )}

      {showAddQuestion && (
        <AddQuestionModal
          assessmentId={id}
          onSaved={() => { setShowAddQuestion(false); loadData(); }}
          onClose={() => setShowAddQuestion(false)}
        />
      )}

      <Link href="/recruiter" className="text-sm text-muted hover:text-accent">← Back</Link>

      <div className="card-panel">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-sans text-2xl font-extrabold">{assessment.title}</h1>
            <p className="mt-1 text-sm text-muted">{assessment.role}</p>
            <div className="mt-3"><StatusBadge status={assessment.status} /></div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={handleDuplicate}>Duplicate</button>
            {assessment.status === "draft" && (
              <button type="button" className="btn-primary" onClick={() => setShowPubConfirm(true)}>Publish (Active)</button>
            )}
            {assessment.status === "active" && (
              <button type="button" className="btn-secondary" onClick={() => setStatus("archived")}>Archive</button>
            )}
            <button type="button" className="btn-danger" onClick={() => setShowDelAssess(true)}>Delete</button>
          </div>
        </div>

        <div className="mt-6 grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-lg bg-surface p-3">
            <p className="text-xs text-muted">Duration</p>
            <p>{assessment.duration_minutes} min</p>
          </div>
          <div className="rounded-lg bg-surface p-3">
            <p className="text-xs text-muted">Types</p>
            <p>{assessment.types.join(", ")}</p>
          </div>
          <div className="rounded-lg bg-surface p-3">
            <p className="text-xs text-muted">Questions</p>
            <p>{questions.length}</p>
          </div>
          <div className="rounded-lg bg-surface p-3">
            <p className="text-xs text-muted">Pass Score</p>
            <p>{assessment.pass_score ?? 0}%</p>
          </div>
          <div className="rounded-lg bg-surface p-3">
            <p className="text-xs text-muted">Start Date</p>
            <p>{assessment.start_date ?? "Not set"}</p>
          </div>
          <div className="rounded-lg bg-surface p-3">
            <p className="text-xs text-muted">End Date</p>
            <p>{assessment.end_date ?? "Not set"}</p>
          </div>
          <div className="rounded-lg bg-surface p-3">
            <p className="text-xs text-muted">Section Cutoffs</p>
            {renderCutoffs()}
          </div>
        </div>

        {assessment.status === "active" && (
          <div className="mt-6 rounded-lg border border-accent/20 bg-accent/5 p-4">
            <p className="text-xs uppercase tracking-wider text-accent">Candidate join link</p>
            <div className="mt-2 flex items-start gap-3">
              <p className="break-all text-sm max-w-[70%]">{joinUrl}</p>
              <div className="ml-auto flex items-center gap-2">
                <button type="button" className="btn-secondary"
                  onClick={async () => { try { await navigator.clipboard.writeText(joinUrl); } catch {} }}>
                  Copy
                </button>
              </div>
            </div>
            <p className="mt-2 text-xs text-muted">Share this link with candidates to join the assessment.</p>
          </div>
        )}

        {actionMsg && <p className="mt-4 text-sm text-green">{actionMsg}</p>}
        {error && <p className="mt-4 text-sm text-red">{error}</p>}
      </div>

      <section className="card-panel">
        <div className="flex items-center justify-between">
          <h2 className="font-sans text-lg font-bold">Questions ({questions.length})</h2>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary text-xs" onClick={() => setShowAddQuestion(true)}>
              + Add Question
            </button>
          </div>
        </div>

        {questions.length === 0 ? (
          <div className="mt-4 text-center py-8">
            <p className="text-sm text-muted">No questions yet.</p>
            <div className="mt-4 flex justify-center gap-2">
              {assessment.types.map((type) => (
                <button key={type} type="button" className="btn-secondary text-xs"
                  disabled={regeneratingType === type}
                  onClick={() => handleRegenerateType(type)}>
                  {regeneratingType === type ? "Generating..." : `Generate ${type}`}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-6">
            {Object.entries(groupedQuestions).map(([type, qs]) => (
              <div key={type}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-bold uppercase text-accent">{type} ({qs.length})</h3>
                  <button type="button" className="text-xs text-accent hover:underline"
                    disabled={regeneratingType === type}
                    onClick={() => handleRegenerateType(type)}>
                    {regeneratingType === type ? "Regenerating..." : "Regenerate"}
                  </button>
                </div>
                <div className="space-y-3">
                  {qs.map((q) => (
                    <div key={q.id} className="rounded-lg border border-border bg-surface p-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="badge border border-border text-accent">{q.type}</span>
                        <span className="badge border border-border text-gold">{q.difficulty}</span>
                        <span className="text-muted">{q.points} pts</span>
                        <div className="ml-auto flex gap-2">
                          <button type="button" className="text-xs text-accent hover:underline"
                            onClick={() => handleEditStart(q)}>Edit</button>
                          <button type="button" className="text-xs text-red hover:underline"
                            onClick={() => setDeleteQuestionId(q.id)}>Delete</button>
                        </div>
                      </div>
                      <div className="mt-2 text-sm max-h-24 overflow-auto whitespace-pre-wrap">{q.prompt}</div>
                      {q.options && q.options.length > 0 && (
                        <div className="mt-1 space-y-0.5 text-xs text-muted">
                          {q.options.slice(0, 4).map((opt, oi) => (
                            <div key={oi} className={oi === Number(q.correct_answer) ? "text-green" : ""}>
                              {String.fromCharCode(65 + oi)}. {opt} {oi === Number(q.correct_answer) && "✓"}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ── Add Question Modal ──────────────────────────────────────────────────────────

function AddQuestionModal({ assessmentId, onSaved, onClose }: {
  assessmentId: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  const token = useAuthStore((s) => s.accessToken)!;
  const [type, setType] = useState("mcq");
  const [difficulty, setDifficulty] = useState("medium");
  const [prompt, setPrompt] = useState("");
  const [options, setOptions] = useState<string[]>(["", "", "", ""]);
  const [correctAnswer, setCorrectAnswer] = useState(0);
  const [points, setPoints] = useState(10);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSave() {
    if (!prompt.trim()) return;
    setSaving(true);
    setError("");
    try {
      await api.addQuestion(token, assessmentId, {
        type,
        difficulty,
        prompt: prompt.trim(),
        options: type === "mcq" || type === "aptitude" ? options : [],
        correct_answer: type === "mcq" || type === "aptitude" ? String(correctAnswer) : null,
        test_cases: type === "coding" || type === "sql" ? [] : [],
        points,
      });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add question");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="card-panel mx-4 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <h3 className="font-sans text-lg font-bold">Add Question</h3>
        {error && <p className="mt-2 text-sm text-red">{error}</p>}
        <div className="mt-4 space-y-3">
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="mb-1 block text-xs text-muted">Type</label>
              <select className="input-field" value={type}
                onChange={(e) => { setType(e.target.value); setCorrectAnswer(0); }}>
                {QUESTION_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div className="w-32">
              <label className="mb-1 block text-xs text-muted">Difficulty</label>
              <select className="input-field" value={difficulty}
                onChange={(e) => setDifficulty(e.target.value)}>
                {DIFFICULTIES.map((d) => <option key={d}>{d}</option>)}
              </select>
            </div>
            <div className="w-24">
              <label className="mb-1 block text-xs text-muted">Points</label>
              <input className="input-field" type="number" min={1} value={points}
                onChange={(e) => setPoints(Number(e.target.value))} />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Prompt</label>
            <textarea className="input-field min-h-[80px]" value={prompt}
              onChange={(e) => setPrompt(e.target.value)} placeholder="Enter the question text..." />
          </div>
          {(type === "mcq" || type === "aptitude") && (
            <div>
              <label className="mb-1 block text-xs text-muted">Options (4 required)</label>
              {options.map((opt, i) => (
                <div key={i} className="mb-1 flex items-center gap-2">
                  <span className="text-xs text-muted w-5">{String.fromCharCode(65 + i)}.</span>
                  <input className="input-field flex-1" value={opt}
                    onChange={(e) => setOptions((prev) => { const next = [...prev]; next[i] = e.target.value; return next; })} />
                  <input type="radio" name="add-correct" checked={correctAnswer === i}
                    onChange={() => setCorrectAnswer(i)} title="Mark as correct" />
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" onClick={handleSave} disabled={saving || !prompt.trim()}>
            {saving ? "Saving..." : "Add Question"}
          </button>
        </div>
      </div>
    </div>
  );
}
"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { LoadingSkeleton, Spinner } from "@/components/LoadingSkeleton";
import { api, ApiError } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import type { Question } from "@/types";

const QUESTION_TYPES = ["mcq", "coding", "sql", "aptitude"];
const DIFFICULTIES = ["easy", "medium", "hard"];

type TemplateConfig = {
  role: string;
  skills: string;
  counts: Record<string, number>;
  duration: number;
  passScore: number;
  types: string[];
  jobDescription: string;
};

const TEMPLATES: Record<string, TemplateConfig> = {
  "Backend Engineer": {
    role: "Backend Engineer",
    skills: "Python, FastAPI, PostgreSQL, Docker, REST APIs",
    counts: { mcq: 8, coding: 4, sql: 5, aptitude: 3 },
    duration: 90,
    passScore: 70,
    types: ["mcq", "coding", "sql"],
    jobDescription:
      "Backend Engineer: building APIs, database design, and scalable services. Experience with Python, FastAPI, and PostgreSQL.",
  },
  "Frontend Engineer": {
    role: "Frontend Engineer",
    skills: "JavaScript, TypeScript, React, CSS, Testing",
    counts: { mcq: 8, coding: 4, sql: 0, aptitude: 2 },
    duration: 75,
    passScore: 65,
    types: ["mcq", "coding"],
    jobDescription: "Frontend Engineer: React, TypeScript, component design, and testing.",
  },
  "Full Stack Developer": {
    role: "Full Stack Developer",
    skills: "JavaScript, TypeScript, Python, React, SQL, REST APIs",
    counts: { mcq: 8, coding: 5, sql: 3, aptitude: 2 },
    duration: 120,
    passScore: 70,
    types: ["mcq", "coding", "sql"],
    jobDescription: "Full Stack Developer: frontend and backend skills across the stack.",
  },
  "Data Analyst": {
    role: "Data Analyst",
    skills: "SQL, Excel, Python, Data Visualization",
    counts: { mcq: 6, coding: 0, sql: 8, aptitude: 4 },
    duration: 80,
    passScore: 65,
    types: ["mcq", "sql"],
    jobDescription: "Data Analyst: SQL, data cleaning, and visualization.",
  },
  "Data Scientist": {
    role: "Data Scientist",
    skills: "Python, Statistics, Machine Learning, SQL, Pandas",
    counts: { mcq: 6, coding: 4, sql: 4, aptitude: 4 },
    duration: 120,
    passScore: 70,
    types: ["mcq", "coding", "sql"],
    jobDescription: "Data Scientist: ML modeling, experiments, and data pipelines.",
  },
  "DevOps Engineer": {
    role: "DevOps Engineer",
    skills: "Docker, Kubernetes, CI/CD, Linux, Networking",
    counts: { mcq: 6, coding: 3, sql: 0, aptitude: 4 },
    duration: 90,
    passScore: 68,
    types: ["mcq", "coding"],
    jobDescription: "DevOps Engineer: CI/CD, infra as code, and system reliability.",
  },
  "GenAI Engineer": {
    role: "GenAI Engineer",
    skills: "Python, ML, Prompt Engineering, LLMs, APIs",
    counts: { mcq: 5, coding: 0, sql: 2, aptitude: 5 },
    duration: 100,
    passScore: 72,
    types: ["mcq", "sql", "aptitude"],
    jobDescription: "GenAI Engineer: working with LLMs, prompt design, and evaluation.",
  },
};

export default function NewAssessmentPage() {
  const router = useRouter();
  const token = useAuthStore((s) => s.accessToken)!;

  const [step, setStep] = useState<"form" | "generating" | "preview" | "saving">("form");
  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState("Custom Assessment");
  const [role, setRole] = useState("Backend Engineer");
  const [skills, setSkills] = useState("Python, SQL, REST APIs");
  const [jobDescription, setJobDescription] = useState(
    "Looking for a Backend Engineer with Python, SQL, and REST API skills.",
  );
  const [experienceLevel, setExperienceLevel] = useState("1-3 Years");
  const [types, setTypes] = useState<string[]>(["mcq", "coding"]);
  const [duration, setDuration] = useState(60);
  const [passScore, setPassScore] = useState(70);
  const [proctoring, setProctoring] = useState(true);
  const [questionCounts, setQuestionCounts] = useState<Record<string, number>>({
    mcq: 10,
    coding: 2,
    sql: 5,
    aptitude: 10,
  });
  const [difficulties, setDifficulties] = useState<Record<string, string>>(
    Object.fromEntries(QUESTION_TYPES.map((t) => [t, "medium"])),
  );
  const [sectionCutoffs, setSectionCutoffs] = useState<Record<string, number>>({});
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [genProgress, setGenProgress] = useState<{ type: string; count: number; status: "pending" | "generating" | "done" | "failed" }[]>([]);

  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [previewQuestions, setPreviewQuestions] = useState<Question[]>([]);
  const [editQuestion, setEditQuestion] = useState<Question | null>(null);
  const [editForm, setEditForm] = useState<Partial<Question>>({});
  const [showAddQuestion, setShowAddQuestion] = useState(false);

  const selectedQuestionCount = types.reduce(
    (total, type) => total + (Number(questionCounts[type]) || 0),
    0,
  );

  function toggleType(type: string) {
    setTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type],
    );
  }

  function applyTemplate(name: string) {
    const next = TEMPLATES[name];
    if (!next) return;

    setRole(next.role);
    setSkills(next.skills);
    setQuestionCounts(next.counts);
    setSectionCutoffs({});
    setDuration(next.duration);
    setPassScore(next.passScore);
    setTypes(next.types);
    setJobDescription(next.jobDescription);
    if (!title.trim()) {
      setTitle(`${next.role} Hiring`);
    }
  }

  async function handleCreateAndGenerate(e: FormEvent) {
    e.preventDefault();
    if (types.length === 0) { setError("Select at least one question type"); return; }
    if (selectedQuestionCount <= 0) { setError("Set at least one question"); return; }

    setError("");
    setLoading(true);
    setStep("generating");

    // Init progress
    const countsFiltered = Object.fromEntries(
      Object.entries(questionCounts).filter(([key]) => types.includes(key)),
    );
    setGenProgress(
      types.map((t) => ({
        type: t,
        count: Number(countsFiltered[t]) || 0,
        status: "pending" as const,
      })),
    );

    try {
      const cutoffEntries = Object.entries(sectionCutoffs).filter(([, v]) => v > 0 && v <= 100);
      const section_cutoffs = cutoffEntries.length > 0 ? Object.fromEntries(cutoffEntries) : undefined;

      const assessment = await api.createAssessment(token, {
        title,
        role,
        types,
        duration_minutes: duration,
        proctoring,
        adaptive: false,
        pass_score: passScore,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        section_cutoffs,
        proctoring_options: {
          webcamMonitoring: proctoring,
          tabSwitchDetection: proctoring,
          fullscreenEnforce: proctoring,
          multipleFaceDetection: false,
          blockCopyPaste: proctoring,
          blockRightClick: proctoring,
          aiChatDetection: proctoring,
        },
      });
      setAssessmentId(assessment.id);

      const diffsFiltered = Object.fromEntries(
        Object.entries(difficulties).filter(([key]) => types.includes(key)),
      );

      setGenProgress((prev) =>
        prev.map((p) => ({ ...p, status: "generating" as const })),
      );

      const result = await api.generateQuestions(token, {
        role,
        skills: skills.split(",").map((s) => s.trim()).filter(Boolean),
        difficulty: "medium",
        difficulties: diffsFiltered,
        types,
        counts: countsFiltered,
        job_description: jobDescription,
        experience_level: experienceLevel,
      }, assessment.id);

      const questions: Question[] = (result.questions ?? []).map((q: any, i: number) => ({
        id: q.id ?? `preview-${i}`,
        type: q.type ?? "mcq",
        difficulty: q.difficulty ?? "medium",
        prompt: q.prompt ?? "",
        options: q.options ?? [],
        correct_answer: q.correct_answer ?? null,
        test_cases: q.test_cases ?? [],
        points: q.points ?? 10,
        order: i,
      }));

      setGenProgress((prev) =>
        prev.map((p) => ({
          ...p,
          status: (result.missing ?? []).some((m: string) => m.startsWith(p.type))
            ? ("failed" as const)
            : ("done" as const),
        })),
      );

      if (result.partial && result.missing?.length) {
        setError(
          `Only ${result.generated} of ${selectedQuestionCount} questions generated. Missing: ${result.missing.join("; ")}. Please check your API credits and try again.`,
        );
        setPreviewQuestions(questions);
        return;
      }

      setPreviewQuestions(questions);
      setStep("preview");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "";
      if (msg.includes("429") || msg.includes("insufficient_quota") || msg.includes("402")) {
        setError("AI question generation failed: API quota/credits exhausted. Please check your Groq API key and credits.");
      } else {
        setError(msg || "Failed to create assessment");
      }
      setStep("form");
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateManual() {
    if (types.length === 0) { setError("Select at least one question type"); return; }

    setError("");
    setLoading(true);
    try {
      const cutoffEntries = Object.entries(sectionCutoffs).filter(([, v]) => v > 0 && v <= 100);
      const section_cutoffs = cutoffEntries.length > 0 ? Object.fromEntries(cutoffEntries) : undefined;

      const assessment = await api.createAssessment(token, {
        title,
        role,
        types,
        duration_minutes: duration,
        proctoring,
        adaptive: false,
        pass_score: passScore,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        section_cutoffs,
        proctoring_options: {
          webcamMonitoring: proctoring,
          tabSwitchDetection: proctoring,
          fullscreenEnforce: proctoring,
          multipleFaceDetection: false,
          blockCopyPaste: proctoring,
          blockRightClick: proctoring,
          aiChatDetection: proctoring,
        },
      });
      setAssessmentId(assessment.id);
      setPreviewQuestions([]);
      setStep("preview");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create assessment");
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveQuestions() {
    if (!assessmentId) return;
    setStep("saving");
    setLoading(true);
    try {
      const questions = previewQuestions.map((q) => ({
        type: q.type,
        difficulty: q.difficulty,
        prompt: q.prompt,
        options: q.options,
        correct_answer: q.correct_answer ? String(q.correct_answer) : null,
        test_cases: q.test_cases,
        points: q.points,
      }));
      await api.batchSaveQuestions(token, assessmentId, questions);
      router.push(`/recruiter/assessments/${assessmentId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save questions");
      setStep("preview");
    } finally {
      setLoading(false);
    }
  }

  async function handleRegenerateType(type: string) {
    if (!assessmentId) return;
    setLoading(true);
    try {
      const diffsFiltered = Object.fromEntries(
        Object.entries(difficulties).filter(([key]) => key === type),
      );
      const result = await api.generateQuestions(token, {
        role,
        skills: skills.split(",").map((s) => s.trim()).filter(Boolean),
        difficulty: difficulties[type] ?? "medium",
        difficulties: diffsFiltered,
        types: [type],
        counts: { [type]: questionCounts[type] ?? 1 },
        job_description: jobDescription,
        experience_level: experienceLevel,
      });

      const newQuestions: Question[] = (result.questions ?? []).map((q: any, i: number) => ({
        id: `preview-${type}-${Date.now()}-${i}`,
        type: q.type ?? type,
        difficulty: q.difficulty ?? difficulties[type] ?? "medium",
        prompt: q.prompt ?? "",
        options: q.options ?? [],
        correct_answer: q.correct_answer ?? null,
        test_cases: q.test_cases ?? [],
        points: q.points ?? 10,
        order: i,
      }));

      setPreviewQuestions((prev) => [
        ...prev.filter((q) => q.type !== type),
        ...newQuestions,
      ]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Failed to regenerate ${type} questions`);
    } finally {
      setLoading(false);
    }
  }

  function handleEditStart(q: Question) {
    setEditQuestion(q);
    setEditForm({ ...q, correct_answer: q.correct_answer ?? "" });
  }

  function handleEditSave() {
    if (!editQuestion) return;
    setPreviewQuestions((prev) =>
      prev.map((q) => (q.id === editQuestion.id ? { ...q, ...editForm } as Question : q)),
    );
    setEditQuestion(null);
    setEditForm({});
  }

  function handleDeletePreviewQuestion(id: string) {
    setPreviewQuestions((prev) => prev.filter((q) => q.id !== id));
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  if (step === "generating") {
    const typeLabel: Record<string, string> = {
      mcq: "Multiple Choice",
      coding: "Coding",
      sql: "SQL",
      aptitude: "Aptitude",
    };
    return (
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <Link href="/recruiter" className="text-sm text-muted hover:text-accent">← Back</Link>
        <div className="card-panel mt-6 flex flex-col gap-4 py-8">
          <div className="flex items-center gap-3">
            <Spinner />
            <p className="text-sm font-semibold">Generating questions with AI...</p>
          </div>
          <div className="space-y-2 pl-2">
            {genProgress.map((p) => (
              <div key={p.type} className="flex items-center gap-2 text-sm">
                {p.status === "done" && <span className="text-green-500">✓</span>}
                {p.status === "failed" && <span className="text-red-500">✗</span>}
                {(p.status === "pending" || p.status === "generating") && <span className="text-muted">◌</span>}
                <span className={p.status === "failed" ? "text-red-500" : ""}>
                  {typeLabel[p.type] ?? p.type} ({p.count})
                </span>
                {p.status === "generating" && <span className="text-xs text-muted animate-pulse">generating...</span>}
                {p.status === "done" && <span className="text-xs text-green-500">done</span>}
                {p.status === "failed" && <span className="text-xs text-red-500">failed (retried)</span>}
              </div>
            ))}
          </div>
          {error && <p className="text-sm text-gold">{error}</p>}
        </div>
      </div>
    );
  }

  if (step === "saving") {
    return (
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <div className="card-panel mt-6 flex flex-col items-center gap-4 py-12">
          <Spinner />
          <p className="text-muted">Saving questions...</p>
        </div>
      </div>
    );
  }

  if (step === "preview" && assessmentId) {
    const grouped = previewQuestions.reduce<Record<string, Question[]>>((acc, q) => {
      (acc[q.type] ??= []).push(q);
      return acc;
    }, {});

    return (
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <div className="mt-4 flex items-center justify-between">
          <div>
            <h1 className="font-sans text-2xl font-extrabold">Review Questions</h1>
            <p className="mt-1 text-sm text-muted">{previewQuestions.length} question{previewQuestions.length !== 1 ? "s" : ""} for "{title}"</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={() => { setStep("form"); setError(""); }}>
              Back to Edit
            </button>
          </div>
        </div>

        {error && <p className="mt-4 text-sm text-red">{error}</p>}

        {previewQuestions.length === 0 && (
          <div className="card-panel mt-6 py-8 text-center">
            <p className="text-muted">No questions yet. Click <strong>+ Add Manual Question</strong> below to start adding questions.</p>
          </div>
        )}

        {Object.entries(grouped).map(([type, questions]) => (
          <section key={type} className="card-panel mt-6">
            <div className="flex items-center justify-between">
              <h2 className="font-sans text-lg font-bold uppercase text-accent">{type} ({questions.length})</h2>
              <button
                type="button"
                className="btn-secondary text-xs"
                disabled={loading}
                onClick={() => handleRegenerateType(type)}
              >
                {loading ? "Regenerating..." : "Regenerate"}
              </button>
            </div>
            <div className="mt-4 space-y-4">
              {questions.map((q, i) => (
                <div key={q.id} className="rounded-lg border border-border bg-surface p-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-muted">#{i + 1}</span>
                    <span className="badge border border-border text-gold">{q.difficulty}</span>
                    <span className="text-muted">{q.points} pts</span>
                    <div className="ml-auto flex gap-2">
                      <button type="button" className="text-xs text-accent hover:underline" onClick={() => handleEditStart(q)}>Edit</button>
                      <button type="button" className="text-xs text-red hover:underline" onClick={() => handleDeletePreviewQuestion(q.id)}>Remove</button>
                    </div>
                  </div>
                  <div className="mt-2 text-sm max-h-20 overflow-auto whitespace-pre-wrap">{q.prompt}</div>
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
          </section>
        ))}

        <div className="mt-6 flex items-center justify-between border-t border-border pt-5">
          <button type="button" className="btn-secondary" onClick={() => { setShowAddQuestion(true); setError(""); }}>
            + Add Manual Question
          </button>
          <div className="flex gap-3">
            {error && <p className="text-sm text-red">{error}</p>}
            <button type="button" className="btn-primary" disabled={loading} onClick={handleSaveQuestions}>
              {loading ? <><Spinner /> Saving...</> : `Save ${previewQuestions.length} Questions`}
            </button>
          </div>
        </div>

        {showAddQuestion && (
          <AddQuestionModal
            onSave={(q: any) => {
              setPreviewQuestions((prev) => [...prev, q]);
              setShowAddQuestion(false);
            }}
            onClose={() => setShowAddQuestion(false)}
          />
        )}

        {editQuestion && (
          <EditQuestionModal
            question={editQuestion}
            form={editForm}
            onChange={setEditForm}
            onSave={handleEditSave}
            onClose={() => setEditQuestion(null)}
          />
        )}
      </div>
    );
  }

  // ── Form Step ───────────────────────────────────────────────────────────────

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6">
      <Link href="/recruiter" className="text-sm text-muted hover:text-accent">
        ← Back to dashboard
      </Link>

      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-sans text-3xl font-extrabold">Create Assessment</h1>
          <p className="mt-1 text-sm text-muted">Choose a role, sections, and question count.</p>
        </div>
        <select
          className="input-field max-w-xs"
          value={template}
          onChange={(e) => {
            const value = e.target.value;
            setTemplate(value);
            if (value !== "Custom Assessment") applyTemplate(value);
          }}
        >
          <option>Custom Assessment</option>
          {Object.keys(TEMPLATES).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>

      <form onSubmit={handleCreateAndGenerate} className="card-panel mt-6 space-y-6">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-muted">Assessment Name</label>
            <input className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Backend Engineer Hiring" required />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Target Role</label>
            <input className="input-field" value={role} onChange={(e) => setRole(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Skills</label>
            <input className="input-field" value={skills} onChange={(e) => setSkills(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Experience Level</label>
            <select className="input-field" value={experienceLevel} onChange={(e) => setExperienceLevel(e.target.value)}>
              <option>Fresher</option>
              <option>0-1 Years</option>
              <option>1-3 Years</option>
              <option>3-5 Years</option>
              <option>5+ Years</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Duration (min)</label>
            <input className="input-field" type="number" min={15} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Pass Score (%)</label>
            <input className="input-field" type="number" min={0} max={100} value={passScore} onChange={(e) => setPassScore(Number(e.target.value))} />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Start Date</label>
            <input className="input-field" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">End Date</label>
            <input className="input-field" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} min={startDate || undefined} />
          </div>
        </div>

        <div className="rounded-lg border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Question Sections</p>
              <p className="text-xs text-muted">{selectedQuestionCount} questions (AI-generated)</p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {QUESTION_TYPES.map((type) => (
              <button key={type} type="button" onClick={() => toggleType(type)}
                className={`rounded border px-3 py-1.5 text-xs uppercase ${
                  types.includes(type) ? "border-accent bg-accent/10 text-accent" : "border-border text-muted"
                }`}>
                {type}
              </button>
            ))}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {types.map((type) => (
              <div key={type} className="rounded-lg border border-border/60 p-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs uppercase text-muted">{type}</label>
                  <select
                    className="rounded border border-border bg-card px-2 py-1 text-xs"
                    value={difficulties[type] ?? "medium"}
                    onChange={(e) => setDifficulties((prev) => ({ ...prev, [type]: e.target.value }))}
                  >
                    {DIFFICULTIES.map((d) => <option key={d}>{d}</option>)}
                  </select>
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <div className="flex-1">
                    <label className="mb-0.5 block text-[10px] text-muted">Count</label>
                    <input className="input-field" type="number" min={0} max={50}
                      value={questionCounts[type] ?? 0}
                      onChange={(e) => setQuestionCounts((prev) => ({ ...prev, [type]: Number(e.target.value) }))}
                    />
                  </div>
                  <div className="w-20">
                    <label className="mb-0.5 block text-[10px] text-muted">Cutoff %</label>
                    <input className="input-field text-xs" type="number" min={0} max={100} placeholder="--"
                      value={sectionCutoffs[type] ?? ""}
                      onChange={(e) => setSectionCutoffs((prev) => ({ ...prev, [type]: e.target.value ? Number(e.target.value) : 0 }))}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <label className="flex items-center gap-2 text-sm text-muted">
            <input type="checkbox" checked={proctoring} onChange={(e) => setProctoring(e.target.checked)} />
            Enable proctoring
          </label>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {error && <p className="text-sm text-red">{error}</p>}
            <button type="submit" className="btn-primary inline-flex items-center gap-2" disabled={loading}>
              {loading ? <><Spinner /> Creating...</> : "Generate Questions"}
            </button>
            <button type="button" className="btn-secondary" disabled={loading} onClick={handleCreateManual}>
              Add Questions Manually
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

// ── Add Question Modal ──────────────────────────────────────────────────────────

function AddQuestionModal({ onSave, onClose }: {
  onSave: (q: { type: string; difficulty: string; prompt: string; options: string[]; correct_answer: string | null; test_cases: any[]; points: number }) => void;
  onClose: () => void;
}) {
  const [type, setType] = useState("mcq");
  const [difficulty, setDifficulty] = useState("medium");
  const [prompt, setPrompt] = useState("");
  const [options, setOptions] = useState<string[]>(["", "", "", ""]);
  const [correctAnswer, setCorrectAnswer] = useState(0);
  const [points, setPoints] = useState(10);

  function handleSave() {
    if (!prompt.trim()) return;
    onSave({
      type,
      difficulty,
      prompt: prompt.trim(),
      options: type === "mcq" || type === "aptitude" ? options : [],
      correct_answer: type === "mcq" || type === "aptitude" ? String(correctAnswer) : null,
      test_cases: type === "coding" || type === "sql" ? [] : [],
      points,
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="card-panel mx-4 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <h3 className="font-sans text-lg font-bold">Add Question</h3>
        <div className="mt-4 space-y-3">
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="mb-1 block text-xs text-muted">Type</label>
              <select className="input-field" value={type} onChange={(e) => { setType(e.target.value); setCorrectAnswer(0); }}>
                {QUESTION_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div className="w-32">
              <label className="mb-1 block text-xs text-muted">Difficulty</label>
              <select className="input-field" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                {DIFFICULTIES.map((d) => <option key={d}>{d}</option>)}
              </select>
            </div>
            <div className="w-24">
              <label className="mb-1 block text-xs text-muted">Points</label>
              <input className="input-field" type="number" min={1} value={points} onChange={(e) => setPoints(Number(e.target.value))} />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Prompt</label>
            <textarea className="input-field min-h-[80px]" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          </div>
          {(type === "mcq" || type === "aptitude") && (
            <div>
              <label className="mb-1 block text-xs text-muted">Options (4 required)</label>
              {options.map((opt, i) => (
                <div key={i} className="mb-1 flex items-center gap-2">
                  <span className="text-xs text-muted w-5">{String.fromCharCode(65 + i)}.</span>
                  <input className="input-field flex-1" value={opt}
                    onChange={(e) => setOptions((prev) => { const next = [...prev]; next[i] = e.target.value; return next; })}
                  />
                  <input type="radio" name="correct" checked={correctAnswer === i}
                    onChange={() => setCorrectAnswer(i)} title="Correct answer"
                  />
                </div>
              ))}
            </div>
          )}
          {(type === "coding" || type === "sql") && (
            <p className="text-xs text-muted">Test cases can be added after saving on the detail page.</p>
          )}
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" onClick={handleSave} disabled={!prompt.trim()}>Add Question</button>
        </div>
      </div>
    </div>
  );
}

// ── Edit Question Modal ─────────────────────────────────────────────────────────

function EditQuestionModal({ question, form, onChange, onSave, onClose }: {
  question: Question;
  form: Record<string, any>;
  onChange: (f: Record<string, any>) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="card-panel mx-4 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <h3 className="font-sans text-lg font-bold">Edit Question</h3>
        <div className="mt-4 space-y-3">
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="mb-1 block text-xs text-muted">Type</label>
              <select className="input-field" value={form.type ?? question.type}
                onChange={(e) => onChange({ ...form, type: e.target.value })}>
                {QUESTION_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div className="w-32">
              <label className="mb-1 block text-xs text-muted">Difficulty</label>
              <select className="input-field" value={form.difficulty ?? question.difficulty}
                onChange={(e) => onChange({ ...form, difficulty: e.target.value })}>
                {DIFFICULTIES.map((d) => <option key={d}>{d}</option>)}
              </select>
            </div>
            <div className="w-24">
              <label className="mb-1 block text-xs text-muted">Points</label>
              <input className="input-field" type="number" min={1}
                value={form.points ?? question.points}
                onChange={(e) => onChange({ ...form, points: Number(e.target.value) })}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Prompt</label>
            <textarea className="input-field min-h-[100px]" value={form.prompt ?? question.prompt}
              onChange={(e) => onChange({ ...form, prompt: e.target.value })} />
          </div>
          {(form.type ?? question.type) === "mcq" || (form.type ?? question.type) === "aptitude" ? (
            <div>
              <label className="mb-1 block text-xs text-muted">Options</label>
              {((form.options ?? question.options) ?? []).slice(0, 4).map((opt: string, i: number) => (
                <div key={i} className="mb-1 flex items-center gap-2">
                  <span className="text-xs text-muted w-5">{String.fromCharCode(65 + i)}.</span>
                  <input className="input-field flex-1" value={opt}
                    onChange={(e) => {
                      const opts = [...((form.options ?? question.options) ?? [])];
                      opts[i] = e.target.value;
                      onChange({ ...form, options: opts });
                    }}
                  />
                  <input type="radio" name="edit-correct" checked={Number(form.correct_answer ?? question.correct_answer) === i}
                    onChange={() => onChange({ ...form, correct_answer: String(i) })} title="Correct answer" />
                </div>
              ))}
            </div>
          ) : null}
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" onClick={onSave}>Save</button>
        </div>
      </div>
    </div>
  );
}
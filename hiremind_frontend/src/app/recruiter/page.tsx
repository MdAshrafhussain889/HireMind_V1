"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import { ApiError, api } from "@/lib/api";
import { formatDate } from "@/lib/utils";
import { useAuthStore } from "@/store/auth";
import type { Assessment, RecruiterAttempt } from "@/types";

export default function RecruiterDashboard() {
  const router = useRouter();
  const token = useAuthStore((s) => s.accessToken)!;
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [attempts, setAttempts] = useState<RecruiterAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        const [a, t] = await Promise.all([
          api.listAssessments(token),
          api.recruiterAttempts(token),
        ]);
        setAssessments(a);
        setAttempts(t);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setError("Session expired. Redirecting to login...");
          setTimeout(() => { useAuthStore.getState().logout(); router.replace("/login"); }, 1500);
        } else {
          setError(err instanceof ApiError ? err.message : "Failed to load data");
        }
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [token, router]);

  async function deleteAssessment(id: string) {
    setDeleting(true);
    try {
      await api.deleteAssessment(token, id);
      setAssessments((prev) => prev.filter((a) => a.id !== id));
    } catch (err) {
      console.error("Delete failed:", err);
      alert("Delete failed. Check console for details.");
    } finally {
      setDeleting(false);
      setDeleteConfirmId(null);
    }
  }

  async function evaluate(attemptId: string) {
    setEvaluatingId(attemptId);
    try {
      await api.evaluateAttempt(token, attemptId);
      const updated = await api.recruiterAttempts(token);
      setAttempts(updated);
    } finally {
      setEvaluatingId(null);
    }
  }

  if (error) {
    return <p className="text-center text-muted">{error}</p>;
  }

  if (loading) {
    return <p className="text-center text-muted">Loading dashboard...</p>;
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-sans text-3xl font-extrabold">Recruiter Dashboard</h1>
          <p className="mt-1 text-sm text-muted">Manage assessments and review candidates</p>
        </div>
        <Link href="/recruiter/assessments/new" className="btn-primary">
          + New Assessment
        </Link>
      </div>

      <div className="grid gap-4 md:grid-cols-5">
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Assessments</p>
          <p className="mt-2 font-sans text-3xl font-extrabold text-accent">
            {assessments.length}
          </p>
        </div>
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Total Attempts</p>
          <p className="mt-2 font-sans text-3xl font-extrabold text-white">
            {attempts.length}
          </p>
        </div>
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Passed</p>
          <p className="mt-2 font-sans text-3xl font-extrabold text-green">
            {attempts.filter((a) => a.result === "PASS").length}
          </p>
        </div>
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Failed</p>
          <p className="mt-2 font-sans text-3xl font-extrabold text-red">
            {attempts.filter((a) => a.result === "FAIL").length}
          </p>
        </div>
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Evaluated</p>
          <p className="mt-2 font-sans text-3xl font-extrabold text-purple">
            {attempts.filter((a) => a.status === "evaluated").length}
          </p>
        </div>
      </div>

      <section className="card-panel">
        <h2 className="font-sans text-lg font-bold">Your Assessments</h2>
        {assessments.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No assessments yet. Create your first one.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-muted">
                <tr>
                  <th className="pb-3">Title</th>
                  <th className="pb-3">Role</th>
                  <th className="pb-3">Status</th>
                  <th className="pb-3">Created</th>
                  <th className="pb-3"></th>
                </tr>
              </thead>
              <tbody>
                {assessments.map((a) => (
                  <tr key={a.id} className="border-t border-border/60">
                    <td className="py-3">{a.title}</td>
                    <td className="py-3 text-muted">{a.role}</td>
                    <td className="py-3">
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="py-3 text-muted">{formatDate(a.created_at)}</td>
                    <td className="py-3 text-right">
                      <div className="flex justify-end gap-3">
                        <Link
                          href={`/recruiter/assessments/${a.id}`}
                          className="text-accent hover:underline"
                        >
                          Open
                        </Link>
                        <button
                          type="button"
                          className="text-red hover:underline"
                          onClick={() => setDeleteConfirmId(a.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card-panel">
        <h2 className="font-sans text-lg font-bold">Recent Attempts</h2>
        {attempts.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No candidate attempts yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-muted">
                <tr>
                  <th className="pb-3">Candidate</th>
                  <th className="pb-3">Status</th>
                  <th className="pb-3">Score</th>
                  <th className="pb-3">Result</th>
                  <th className="pb-3">Submitted</th>
                  <th className="pb-3"></th>
                </tr>
              </thead>
              <tbody>
                {attempts.slice(0, 10).map((a) => (
                  <tr key={a.attempt_id} className="border-t border-border/60">
                    <td className="py-3">
                      <div>{a.candidate_name}</div>
                      <div className="text-xs text-muted">{a.candidate_email}</div>
                    </td>
                    <td className="py-3">
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="py-3">{a.total_score ?? "—"}</td>
                    <td className="py-3">
                      {a.result === "PASS" ? (
                        <span className="badge border border-green/30 bg-green/10 text-green">
                          PASS
                        </span>
                      ) : a.result === "FAIL" ? (
                        <span className="badge border border-red/30 bg-red/10 text-red">
                          FAIL
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="py-3 text-muted">{formatDate(a.submitted_at)}</td>
                    <td className="py-3 text-right">
                      <div className="flex justify-end gap-3">
                        <Link
                          href={`/recruiter/proctor/${a.attempt_id}`}
                          className="text-xs text-muted hover:text-accent"
                        >
                          Live Proctor
                        </Link>
                      {a.status === "submitted" && (
                        <button
                          type="button"
                          className="text-xs text-accent hover:underline"
                          disabled={evaluatingId === a.attempt_id}
                          onClick={() => evaluate(a.attempt_id)}
                        >
                          {evaluatingId === a.attempt_id ? "Evaluating..." : "AI Evaluate"}
                        </button>
                      )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {deleteConfirmId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="card-panel mx-4 w-full max-w-md">
            <h3 className="font-sans text-lg font-bold">Delete Assessment</h3>
            <p className="mt-2 text-sm text-muted">Are you sure? This cannot be undone.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setDeleteConfirmId(null)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => deleteAssessment(deleteConfirmId)}
                disabled={deleting}
              >
                {deleting ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

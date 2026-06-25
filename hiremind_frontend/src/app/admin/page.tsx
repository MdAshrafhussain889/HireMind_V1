"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { formatDate } from "@/lib/utils";
import { useAuthStore } from "@/store/auth";
import { Spinner } from "@/components/LoadingSkeleton";
import type { User } from "@/types";

interface SystemStats {
  total_users: number;
  total_recruiters: number;
  total_candidates: number;
  total_admins: number;
  pending_recruiters: number;
  total_assessments: number;
  total_attempts: number;
}

export default function AdminPage() {
  const token = useAuthStore((s) => s.accessToken)!;
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [pendingRecruiters, setPendingRecruiters] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, p] = await Promise.all([
        api.adminStats(token),
        api.adminPendingRecruiters(token),
      ]);
      setStats(s);
      setPendingRecruiters(p);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  async function approveRecruiter(recruiterId: string, action: "approve" | "reject") {
    setActionMsg("");
    try {
      await api.adminApproveRecruiter(token, recruiterId, action);
      setActionMsg(`Recruiter ${action === "approve" ? "approved" : "rejected"}`);
      load();
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : "Action failed");
    }
  }

  if (loading && !stats) {
    return <p className="text-muted">Loading admin panel...</p>;
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-sans text-3xl font-extrabold">Admin Panel</h1>
        <p className="mt-1 text-sm text-muted">Manage users, recruiters, and system settings.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Total Users</p>
          <p className="mt-2 font-sans text-3xl font-extrabold text-accent">{stats?.total_users ?? "—"}</p>
        </div>
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Recruiters</p>
          <p className="mt-2 font-sans text-3xl font-extrabold text-purple">{stats?.total_recruiters ?? "—"}</p>
        </div>
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Candidates</p>
          <p className="mt-2 font-sans text-3xl font-extrabold text-green">{stats?.total_candidates ?? "—"}</p>
        </div>
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Pending Approval</p>
          <p className="mt-2 font-sans text-3xl font-extrabold text-gold">{stats?.pending_recruiters ?? "—"}</p>
        </div>
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Assessments</p>
          <p className="mt-2 font-sans text-3xl font-extrabold">{stats?.total_assessments ?? "—"}</p>
        </div>
        <div className="card-panel">
          <p className="text-xs uppercase tracking-wider text-muted">Attempts</p>
          <p className="mt-2 font-sans text-3xl font-extrabold">{stats?.total_attempts ?? "—"}</p>
        </div>
      </div>

      {actionMsg && <p className="text-sm text-accent">{actionMsg}</p>}

      <section className="card-panel">
        <h2 className="font-sans text-lg font-bold">
          Pending Recruiters
          {pendingRecruiters.length > 0 && (
            <span className="ml-2 text-xs text-gold">({pendingRecruiters.length})</span>
          )}
        </h2>
        {pendingRecruiters.length === 0 ? (
          <p className="mt-4 text-sm text-muted">No pending recruiter approvals.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {pendingRecruiters.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between rounded-lg border border-border bg-surface p-4">
                <div>
                  <p className="font-semibold">{r.name}</p>
                  <p className="text-xs text-muted">{r.email}</p>
                  <p className="mt-1 text-xs text-muted">Registered {formatDate(r.created_at)}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    onClick={() => approveRecruiter(r.id, "approve")}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="btn-danger text-xs"
                    onClick={() => approveRecruiter(r.id, "reject")}
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

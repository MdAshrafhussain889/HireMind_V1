"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useAuthStore } from "@/store/auth";

export default function JoinAssessmentPage() {
  const { assessmentId } = useParams<{ assessmentId: string }>();
  const router = useRouter();
  const role = useAuthStore((s) => s.role);
  const token = useAuthStore((s) => s.accessToken);
  const hydrated = useAuthStore((s) => s.hydrated);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!hydrated) return;

    if (!token) {
      router.replace(`/login?redirect=${encodeURIComponent(`/candidate/join/${assessmentId}`)}`);
      return;
    }

    async function start() {
      try {
        const result = await api.startAttempt(token!, assessmentId);
        router.replace(
          `/candidate/attempt/${result.attempt_id}?assessmentId=${assessmentId}`,
        );
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? err.message
            : "Could not start assessment. Is it active?";
        setError(msg);
      }
    }
    start();
  }, [hydrated, token, assessmentId, router]);

  if (error) {
    return (
      <div className="card-panel mx-auto max-w-lg text-center">
        <p className="text-red">{error}</p>
        <button
          type="button"
          className="btn-secondary mt-4"
          onClick={() => router.push("/candidate")}
        >
          Back to dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-[40vh] items-center justify-center text-muted">
      Starting assessment session...
    </div>
  );
}

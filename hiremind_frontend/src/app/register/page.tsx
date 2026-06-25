"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { useAuthStore } from "@/store/auth";
import { Spinner } from "@/components/LoadingSkeleton";

export default function RegisterPage() {
  const router = useRouter();
  const register = useAuthStore((s) => s.register);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [role, setRole] = useState("candidate");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");

    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setLoading(true);
    try {
      const result = await register(name, email, password, role);
      if (result.recruiter_status === "pending") {
        setSuccess("Account created! Your recruiter account is awaiting approval from an admin.");
      } else {
        setSuccess("Account created successfully! Redirecting to login...");
        setTimeout(() => router.push("/login"), 2000);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Registration failed";
      if (msg.includes("already registered")) {
        setError("This email is already registered. Please sign in.");
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <Link href="/" className="font-sans text-2xl font-extrabold tracking-tight">
            Hire<span className="text-accent">Mind</span>
          </Link>
          <p className="mt-2 text-sm text-muted">Create your account</p>
        </div>

        <form onSubmit={handleSubmit} className="card-panel space-y-4">
          <div>
            <label className="mb-1 block text-xs text-muted">Full Name</label>
            <input
              className="input-field"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="John Doe"
              required
              autoComplete="name"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-muted">Email</label>
            <input
              className="input-field"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
              autoComplete="email"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-muted">Password</label>
            <input
              className="input-field"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              required
              autoComplete="new-password"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-muted">Confirm Password</label>
            <input
              className="input-field"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat your password"
              required
              autoComplete="new-password"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-muted">I am a</label>
            <div className="flex gap-2">
              <button
                type="button"
                className={`flex-1 rounded-lg border px-3 py-2 text-sm transition ${
                  role === "candidate"
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-border text-muted hover:border-accent/40"
                }`}
                onClick={() => setRole("candidate")}
              >
                Candidate
              </button>
              <button
                type="button"
                className={`flex-1 rounded-lg border px-3 py-2 text-sm transition ${
                  role === "recruiter"
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-border text-muted hover:border-accent/40"
                }`}
                onClick={() => setRole("recruiter")}
              >
                Recruiter
              </button>
            </div>
            {role === "recruiter" && (
              <p className="mt-2 text-xs text-gold">
                Recruiter accounts require admin approval before creating assessments.
              </p>
            )}
          </div>

          {error && <p className="text-sm text-red">{error}</p>}
          {success && <p className="text-sm text-green">{success}</p>}

          <button type="submit" className="btn-primary w-full" disabled={loading}>
            {loading ? <><Spinner /> Creating account...</> : "Create account"}
          </button>

          <p className="text-center text-xs text-muted">
            Already have an account?{" "}
            <Link href="/login" className="text-accent hover:underline">
              Sign in
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}

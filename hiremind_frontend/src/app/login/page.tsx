"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { useAuthStore } from "@/store/auth";
import { Spinner } from "@/components/LoadingSkeleton";

export default function LoginPage() {
  const router = useRouter();
  const login = useAuthStore((s) => s.login);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(email, password);
      const role = useAuthStore.getState().role;
      if (role === "recruiter") router.push("/recruiter");
      else if (role === "candidate") router.push("/candidate");
      else if (role === "admin") router.push("/admin");
      else router.push("/");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Login failed";
      if (msg.includes("401")) setError("Invalid email or password");
      else if (msg.includes("429")) setError("Too many attempts. Try again later.");
      else if (msg.includes("403")) setError("Account is disabled");
      else setError(msg);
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
          <p className="mt-2 text-sm text-muted">Sign in to your account</p>
        </div>

        <form onSubmit={handleSubmit} className="card-panel space-y-4">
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
              placeholder="Enter your password"
              required
              autoComplete="current-password"
            />
          </div>

          {error && <p className="text-sm text-red">{error}</p>}

          <button type="submit" className="btn-primary w-full" disabled={loading}>
            {loading ? <><Spinner /> Signing in...</> : "Sign in"}
          </button>

          <div className="relative py-2">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center">
              <span className="bg-card px-2 text-xs text-muted">or</span>
            </div>
          </div>

          <button
            type="button"
            className="btn-secondary w-full"
            onClick={() => {
              window.location.href = `${process.env.NEXT_PUBLIC_API_URL}/api/auth/google/login`;
            }}
          >
            Continue with Google
          </button>

          <p className="text-center text-xs text-muted">
            Don&apos;t have an account?{" "}
            <Link href="/register" className="text-accent hover:underline">
              Sign up
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}

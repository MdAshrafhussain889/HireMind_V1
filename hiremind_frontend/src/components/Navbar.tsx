"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/auth";

export function Navbar() {
  const router = useRouter();
  const { isAuthenticated, user, role, logout } = useAuthStore();

  async function handleLogout() {
    await logout();
    router.push("/login");
  }

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-bg/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <Link href="/" className="font-sans text-lg font-extrabold tracking-tight">
          Hire<span className="text-accent">Mind</span>
        </Link>

        <nav className="flex items-center gap-3 text-sm">
          {isAuthenticated ? (
            <>
              {role === "recruiter" && (
                <Link href="/recruiter" className="text-muted transition hover:text-accent">
                  Dashboard
                </Link>
              )}
              {role === "candidate" && (
                <Link href="/candidate" className="text-muted transition hover:text-accent">
                  Dashboard
                </Link>
              )}
              {role === "admin" && (
                <Link href="/admin" className="text-muted transition hover:text-accent">
                  Admin
                </Link>
              )}
              <span className="text-xs text-muted">
                {user?.name ?? user?.email ?? ""}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="text-xs text-muted transition hover:text-red"
              >
                Logout
              </button>
            </>
          ) : (
            <>
              <Link href="/recruiter" className="text-muted transition hover:text-accent">
                Recruiter
              </Link>
              <Link href="/candidate" className="text-muted transition hover:text-accent">
                Candidate
              </Link>
              <Link href="/login" className="btn-primary text-xs">
                Sign in
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

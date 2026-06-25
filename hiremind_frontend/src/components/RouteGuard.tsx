"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuthStore } from "@/store/auth";

interface Props {
  children: React.ReactNode;
  allowedRoles?: string[];
}

export function RouteGuard({ children, allowedRoles }: Props) {
  const router = useRouter();
  const { isAuthenticated, role, hydrated } = useAuthStore();

  useEffect(() => {
    if (!hydrated) return;
    if (!isAuthenticated) {
      router.replace("/login");
      return;
    }
    if (allowedRoles && role && !allowedRoles.includes(role)) {
      if (role === "recruiter") router.replace("/recruiter");
      else if (role === "candidate") router.replace("/candidate");
      else if (role === "admin") router.replace("/admin");
      else router.replace("/");
    }
  }, [hydrated, isAuthenticated, role, allowedRoles, router]);

  if (!hydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-muted">Loading...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-muted">Redirecting to login...</p>
      </div>
    );
  }

  if (allowedRoles && role && !allowedRoles.includes(role)) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-muted">Redirecting...</p>
      </div>
    );
  }

  return <>{children}</>;
}

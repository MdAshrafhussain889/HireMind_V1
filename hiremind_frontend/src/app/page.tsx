"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { useAuthStore } from "@/store/auth";

export default function HomePage() {
  const router = useRouter();
  const { isAuthenticated, role, hydrated } = useAuthStore();

  useEffect(() => {
    if (!hydrated || !isAuthenticated) return;
    if (role === "recruiter") router.replace("/recruiter");
    else if (role === "candidate") router.replace("/candidate");
    else if (role === "admin") router.replace("/admin");
  }, [hydrated, isAuthenticated, role, router]);

  return (
    <main>
      <Navbar />
      <section className="mx-auto flex max-w-4xl flex-col items-center px-4 py-24 text-center">
        <h1 className="font-sans text-5xl font-extrabold tracking-tight md:text-7xl">
          HireMind <span className="text-accent">AI</span>
        </h1>
        <p className="mt-6 max-w-2xl text-base text-muted md:text-lg">
          Intelligent adaptive hiring and assessment — AI question generation,
          sandboxed code execution, live proctoring, and GPT-4o mini evaluation.
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          {isAuthenticated ? (
            <Link
              href={role === "recruiter" ? "/recruiter" : role === "candidate" ? "/candidate" : role === "admin" ? "/admin" : "/login"}
              className="btn-primary"
            >
              Go to Dashboard
            </Link>
          ) : (
            <>
              <Link href="/register" className="btn-primary">
                Get Started
              </Link>
              <Link href="/login" className="btn-secondary">
                Sign in
              </Link>
            </>
          )}
        </div>
        <div className="mt-16 grid w-full gap-4 text-left md:grid-cols-3">
          {[
            { title: "For Recruiters", desc: "Create assessments, generate questions with AI, evaluate candidates." },
            { title: "For Candidates", desc: "Take MCQ and coding tests in a secure proctored session." },
            { title: "AI Reports", desc: "Composite scores, strengths, gaps, and hiring recommendations." },
          ].map((item) => (
            <div key={item.title} className="card-panel">
              <h3 className="font-sans text-sm font-bold text-accent">{item.title}</h3>
              <p className="mt-2 text-sm text-muted">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

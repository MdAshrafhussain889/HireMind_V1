"use client";

export function LoadingSkeleton({ variant = "text" }: { variant?: "card" | "text" | "list" }) {
  if (variant === "card") {
    return (
      <div className="animate-pulse rounded-xl border border-border bg-card p-6">
        <div className="mb-3 h-5 w-2/3 rounded bg-surface" />
        <div className="mb-2 h-3 w-full rounded bg-surface" />
        <div className="mb-2 h-3 w-5/6 rounded bg-surface" />
        <div className="h-3 w-1/2 rounded bg-surface" />
      </div>
    );
  }

  if (variant === "list") {
    return (
      <div className="animate-pulse space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3">
            <div className="h-4 w-4 rounded-full bg-card" />
            <div className="h-3 flex-1 rounded bg-card" />
            <div className="h-3 w-16 rounded bg-card" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="animate-pulse space-y-2">
      <div className="h-3 w-full rounded bg-surface" />
      <div className="h-3 w-5/6 rounded bg-surface" />
      <div className="h-3 w-4/6 rounded bg-surface" />
    </div>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`animate-spin h-5 w-5 ${className}`}
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
      />
    </svg>
  );
}

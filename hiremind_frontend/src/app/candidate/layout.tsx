import { Navbar } from "@/components/Navbar";
import { RouteGuard } from "@/components/RouteGuard";

export default function CandidateLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <RouteGuard allowedRoles={["candidate", "admin"]}>
      <Navbar />
      <div className="mx-auto max-w-6xl px-4 py-8">{children}</div>
    </RouteGuard>
  );
}

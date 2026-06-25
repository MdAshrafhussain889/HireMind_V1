import { Navbar } from "@/components/Navbar";
import { RouteGuard } from "@/components/RouteGuard";

export default function RecruiterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <RouteGuard allowedRoles={["recruiter", "admin"]}>
      <Navbar />
      <div className="mx-auto max-w-6xl px-4 py-8">{children}</div>
    </RouteGuard>
  );
}

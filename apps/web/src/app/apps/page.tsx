import { AuthGate } from "@/components/auth-gate";
import { AppsPortal } from "@/components/apps-portal";

export default function AppsPage() {
  return (
    <AuthGate>
      <AppsPortal />
    </AuthGate>
  );
}

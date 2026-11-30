import type { ReactNode } from "react";

import { AuthGate } from "@/components/auth-gate";
import { AdminLayout } from "@/components/admin-layout";

export default function AdminRootLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGate adminOnly>
      <AdminLayout>{children}</AdminLayout>
    </AuthGate>
  );
}

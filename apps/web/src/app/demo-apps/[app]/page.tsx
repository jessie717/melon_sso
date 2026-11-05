import { DemoOidcApp } from "@/components/demo-oidc-app";
import { isDemoAppSlug } from "@/lib/demo-apps";

export const instant = false;

export default async function DemoAppPage({
  params,
}: {
  params: Promise<{ app: string }>;
}) {
  const { app } = await params;
  if (!isDemoAppSlug(app)) {
    return (
      <main className="flex min-h-screen items-center justify-center px-6">
        <p className="text-sm text-muted">演示应用不存在。</p>
      </main>
    );
  }
  return <DemoOidcApp slug={app} />;
}

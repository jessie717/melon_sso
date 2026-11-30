import { AuthGate } from "@/components/auth-gate";
import { PageShell } from "@/components/page-shell";
import { SetPasswordForm } from "@/components/set-password-form";

export default function SetPasswordPage() {
  return (
    <AuthGate passwordChangeOnly>
      <PageShell
        eyebrow="账号安全"
        title="设置新密码"
        description="管理员重置密码后，首次登录必须设置新密码后才能继续。密码长度为 15–128 个字符。"
      >
        <section className="max-w-xl rounded-2xl border border-border bg-card p-8 shadow-sm">
          <SetPasswordForm />
        </section>
      </PageShell>
    </AuthGate>
  );
}

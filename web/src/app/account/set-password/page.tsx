"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { api, errorMessage } from "@/lib/api";

export default function SetPasswordPage() {
  const router = useRouter();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [policy, setPolicy] = useState({
    minLength: 8,
    requireLetter: true,
    requireNumber: true,
  });

  useEffect(() => {
    api.me().catch(() => router.replace("/login"));
    api
      .passwordPolicy()
      .then((res) => setPolicy(res.data))
      .catch(() => {});
  }, [router]);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError(null);
    setFieldErrors({});
    try {
      await api.completePassword(newPassword, confirmPassword);
      router.replace("/apps");
    } catch (err) {
      setError(errorMessage(err));
      const fields =
        err && typeof err === "object" && "fieldErrors" in err
          ? ((err as { fieldErrors?: Record<string, string> }).fieldErrors ?? {})
          : {};
      setFieldErrors(fields);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>设置新密码</CardTitle>
          <CardDescription>
            管理员已重置您的账号，请设置新密码后继续使用系统。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={onSubmit}>
            <div className="space-y-2">
              <Label htmlFor="newPassword">新密码</Label>
              <div className="flex gap-2">
                <Input
                  id="newPassword"
                  type={show ? "text" : "password"}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={loading}
                />
                <Button type="button" variant="outline" onClick={() => setShow((v) => !v)}>
                  {show ? "隐藏" : "显示"}
                </Button>
              </div>
              {fieldErrors.newPassword ? (
                <p className="text-sm text-destructive">{fieldErrors.newPassword}</p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor="confirmPassword">确认新密码</Label>
              <Input
                id="confirmPassword"
                type={show ? "text" : "password"}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={loading}
              />
              {fieldErrors.confirmPassword ? (
                <p className="text-sm text-destructive">{fieldErrors.confirmPassword}</p>
              ) : null}
            </div>

            <div className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              密码要求：至少 {policy.minLength} 个字符
              {policy.requireLetter ? "、包含字母" : ""}
              {policy.requireNumber ? "、包含数字" : ""}。
            </div>

            {error ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </div>
            ) : null}

            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "保存中..." : "保存并继续"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

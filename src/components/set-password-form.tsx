"use client";

import { Eye, EyeOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

import { fetchCsrfToken, readApiError } from "@/lib/auth-client";

export function SetPasswordForm() {
  const router = useRouter();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }
    if (newPassword !== confirmPassword) {
      setFieldErrors({ confirmPassword: "两次输入的密码不一致。" });
      return;
    }

    setSubmitting(true);
    setErrorMessage("");
    setFieldErrors({});
    try {
      const csrfToken = await fetchCsrfToken();
      const response = await fetch("/api/auth/password/complete", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ newPassword, confirmPassword }),
      });
      if (!response.ok) {
        const apiError = await readApiError(response);
        setFieldErrors(apiError.fieldErrors);
        setErrorMessage(apiError.message);
        return;
      }

      setNewPassword("");
      setConfirmPassword("");
      const continueOidc =
        new URLSearchParams(window.location.search).get("continue") === "oidc";
      if (continueOidc) {
        router.replace("/oidc/authorize?resume=1");
      } else {
        router.replace("/apps");
        router.refresh();
      }
    } catch {
      setErrorMessage("无法连接认证服务，请稍后重试。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="space-y-5" onSubmit={handleSubmit}>
      <label className="block text-sm font-medium">
        新密码
        <span className="relative mt-2 block">
          <input
            autoComplete="new-password"
            className="h-11 w-full rounded-lg border border-border px-3 pr-12 outline-none focus:border-primary focus:ring-2 focus:ring-blue-100"
            maxLength={128}
            minLength={15}
            name="newPassword"
            required
            type={visible ? "text" : "password"}
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            aria-invalid={!!fieldErrors.newPassword}
            aria-describedby="new-password-help new-password-error"
          />
          <button
            aria-label={visible ? "隐藏新密码" : "显示新密码"}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted hover:text-foreground"
            onClick={() => setVisible((value) => !value)}
            type="button"
          >
            {visible ? (
              <EyeOff aria-hidden="true" size={18} />
            ) : (
              <Eye aria-hidden="true" size={18} />
            )}
          </button>
        </span>
        <span className="mt-2 block text-xs font-normal text-muted" id="new-password-help">
          15–128 个字符；不要求字符类别组合，请避免常见或已泄露密码。
        </span>
        {fieldErrors.newPassword && (
          <span className="mt-1 block text-xs text-red-700" id="new-password-error">
            {fieldErrors.newPassword}
          </span>
        )}
      </label>
      <label className="block text-sm font-medium">
        确认新密码
        <span className="relative mt-2 block">
          <input
            autoComplete="new-password"
            className="h-11 w-full rounded-lg border border-border px-3 pr-12 outline-none focus:border-primary focus:ring-2 focus:ring-blue-100"
            maxLength={128}
            name="confirmPassword"
            required
            type={confirmVisible ? "text" : "password"}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            aria-invalid={!!fieldErrors.confirmPassword}
            aria-describedby="confirm-password-error"
          />
          <button
            aria-label={confirmVisible ? "隐藏确认密码" : "显示确认密码"}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted hover:text-foreground"
            onClick={() => setConfirmVisible((value) => !value)}
            type="button"
          >
            {confirmVisible ? (
              <EyeOff aria-hidden="true" size={18} />
            ) : (
              <Eye aria-hidden="true" size={18} />
            )}
          </button>
        </span>
        {fieldErrors.confirmPassword && (
          <span
            className="mt-1 block text-xs text-red-700"
            id="confirm-password-error"
          >
            {fieldErrors.confirmPassword}
          </span>
        )}
      </label>
      {errorMessage && (
        <p
          aria-live="polite"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          role="alert"
        >
          {errorMessage}
        </p>
      )}
      <button
        className="h-11 w-full rounded-lg bg-primary font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
        disabled={submitting}
        type="submit"
      >
        {submitting ? "正在保存…" : "保存并继续"}
      </button>
    </form>
  );
}

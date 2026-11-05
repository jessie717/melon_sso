"use client";

import { useCallback, useEffect, useState } from "react";

type ToastMessage = { message: string; tone: "success" | "error" };

export function useToast() {
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((message: string, tone: ToastMessage["tone"] = "success") => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const toastElement = toast ? (
    <p
      aria-live={toast.tone === "error" ? "assertive" : "polite"}
      className={`fixed bottom-6 right-6 z-40 rounded-lg px-4 py-3 text-sm text-white shadow-lg ${
        toast.tone === "error" ? "bg-red-800" : "bg-slate-900"
      }`}
      role={toast.tone === "error" ? "alert" : "status"}
    >
      {toast.message}
    </p>
  ) : null;

  return { showToast, toastElement };
}

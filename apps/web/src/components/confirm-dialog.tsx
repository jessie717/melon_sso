"use client";

import { useCallback, useRef, useState } from "react";

type Confirmation = {
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
};

export function useConfirmation() {
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const resolveRef = useRef<((confirmed: boolean) => void) | null>(null);

  const confirm = useCallback((next: Confirmation) => {
    return new Promise<boolean>((resolve) => {
      resolveRef.current?.(false);
      resolveRef.current = resolve;
      setConfirmation(next);
    });
  }, []);

  const finish = useCallback((confirmed: boolean) => {
    resolveRef.current?.(confirmed);
    resolveRef.current = null;
    setConfirmation(null);
  }, []);

  const dialog = confirmation ? (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4"
      onClick={() => finish(false)}
    >
      <section
        aria-labelledby="confirmation-title"
        aria-modal="true"
        className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") finish(false);
        }}
        role="dialog"
        tabIndex={-1}
      >
        <h2 className="text-xl font-semibold" id="confirmation-title">
          {confirmation.title}
        </h2>
        <p className="text-sm leading-6 text-slate-600">{confirmation.description}</p>
        <div className="flex justify-end gap-2">
          <button
            autoFocus
            className="rounded-lg border border-border px-4 py-2 text-sm"
            onClick={() => finish(false)}
            type="button"
          >
            取消
          </button>
          <button
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white ${
              confirmation.destructive
                ? "bg-red-700 hover:bg-red-800"
                : "bg-primary hover:bg-blue-700"
            }`}
            onClick={() => finish(true)}
            type="button"
          >
            {confirmation.confirmLabel ?? "确认"}
          </button>
        </div>
      </section>
    </div>
  ) : null;

  return { confirm, dialog };
}

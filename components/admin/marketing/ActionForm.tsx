"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/app/admin/marketing/actions";

export function ActionForm({
  action,
  children,
  className,
}: {
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
  children: React.ReactNode;
  className?: string;
}) {
  const [state, run] = useActionState(action, null);
  return (
    <form
      action={run}
      className={className}
      onKeyDown={(e) => {
        // Enter in a text box would press the first button, which can be Approve.
        if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.currentTarget.querySelector("button[data-decision]")) e.preventDefault();
      }}
    >
      <input type="hidden" name="decision" defaultValue="" />
      {children}
      {state && (
        <p role="status" className={`mt-3 text-base ${state.ok ? "text-emerald-300" : "text-red-300"}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}

export function Submit({ children, value, secondary, wait = "Working…" }: { children: React.ReactNode; value?: string; secondary?: boolean; wait?: string }) {
  const { pending, data } = useFormStatus();
  const mine = pending && (value === undefined || data?.get("decision") === value);
  return (
    <button
      type="submit"
      data-decision={value}
      onClick={(e) => {
        const field = e.currentTarget.form?.elements.namedItem("decision");
        if (value && field instanceof HTMLInputElement) field.value = value;
      }}
      disabled={pending}
      className={secondary ? "rw-btn-secondary" : "rw-btn-primary"}
    >
      {mine ? wait : children}
    </button>
  );
}

export function CopyButton({ text, children }: { text: string; children: React.ReactNode }) {
  const [label, setLabel] = useState<string | null>(null);
  return (
    <button
      type="button"
      className="rw-btn-secondary"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setLabel("Copied");
        } catch {
          setLabel("Could not copy");
        }
        setTimeout(() => setLabel(null), 2000);
      }}
    >
      {label ?? children}
    </button>
  );
}

/** Checks again every few seconds while a video is being cut, unless someone is typing. */
export function RefreshWhile({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      const typing = document.activeElement?.matches("input, textarea, select");
      const playing = [...document.querySelectorAll("video")].some((v) => !v.paused);
      if (!typing && !playing) router.refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}

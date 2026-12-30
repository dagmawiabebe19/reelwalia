"use client";

import { useFormStatus } from "react-dom";

export function ActionButton({ children, confirm, danger, primary, name, value }: {
  children: React.ReactNode;
  confirm?: string;
  danger?: boolean;
  primary?: boolean;
  name?: string;
  value?: string;
}) {
  const { pending } = useFormStatus();
  const tone = primary ? "bg-white text-black hover:bg-zinc-200" : danger ? "border border-red-500/50 text-red-300 hover:bg-red-500/10" : "border border-white/25 text-white hover:bg-white/10";
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
      className={`inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-semibold transition disabled:opacity-50 ${tone}`}
    >
      {pending ? "Working…" : children}
    </button>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";

type Message = { role: "user" | "assistant"; content: string };

const IDEAS = [
  "What should we promote today?",
  "Make five ads for our most popular series.",
  "Make a Spanish ad for Mexico.",
  "Find 10 Ethiopian entertainment creators we could partner with.",
  "Prepare next week’s posts for Kenya.",
];

export function Assistant({ initial }: { initial: Message[] }) {
  const router = useRouter();
  const [messages, setMessages] = useState(initial);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const first = useRef(true);

  useEffect(() => {
    // Do not pull the page down on first load.
    if (first.current) first.current = false;
    else end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy]);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    setMessages((m) => [...m, { role: "user", content: q }]);
    setQuestion("");
    try {
      const response = await fetch("/api/admin/marketing/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const data = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!response.ok || !data.text) throw new Error(data.error ?? "It took too long. Check Approve; finished work is there.");
      setMessages((m) => [...m, { role: "assistant", content: data.text! }]);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setMessages((m) => m.slice(0, -1));
      setQuestion(q);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rw-admin-panel" aria-label="Assistant">
      {messages.length > 0 && (
        <ul className="mb-5 max-h-[28rem] space-y-4 overflow-y-auto pr-1" aria-live="polite">
          {messages.map((m, i) => (
            <li key={i} className={m.role === "user" ? "ml-auto w-fit max-w-[85%] rounded-xl bg-white/10 px-4 py-3 text-base text-white" : "prose prose-invert max-w-[65ch] text-base text-zinc-100"}>
              {m.role === "user" ? m.content : <ReactMarkdown>{m.content}</ReactMarkdown>}
            </li>
          ))}
          {busy && <li className="text-base text-zinc-300">Working. Making ads can take a minute or two.</li>}
          <div ref={end} />
        </ul>
      )}
      <form
        className="flex flex-col gap-3 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <label htmlFor="ask" className="sr-only">
          Ask for something
        </label>
        <input id="ask" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={2000} placeholder="Tell your marketing team what you need" className="rw-form-input min-h-12" />
        <button type="submit" disabled={busy || !question.trim()} className="rw-btn-primary shrink-0">
          {busy ? "Working…" : "Ask"}
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-3 text-base text-red-300">
          {error}
        </p>
      )}
      {!messages.length && (
        <ul className="mt-4 flex flex-wrap gap-2">
          {IDEAS.map((idea) => (
            <li key={idea}>
              <button type="button" disabled={busy} onClick={() => void ask(idea)} className="min-h-11 rounded-lg border border-white/20 px-3 py-2 text-left text-sm text-zinc-200 hover:border-brand-gold hover:text-white disabled:opacity-50">
                {idea}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

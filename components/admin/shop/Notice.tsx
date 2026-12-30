export type NoticeParams = Promise<{ done?: string; error?: string }>;

export async function Notice({ params }: { params: NoticeParams }) {
  const { done, error } = await params;
  if (!done && !error) return null;
  return (
    <p role={error ? "alert" : "status"} className={`mb-6 rounded-lg border px-4 py-3 text-base ${error ? "border-red-500/40 bg-red-500/10 text-red-200" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"}`}>
      {error ?? done}
    </p>
  );
}

export function NotReady() {
  return (
    <div className="rw-admin-panel text-base text-zinc-200">
      The shop tables are not in the database yet. Apply migration 043 in the Supabase SQL Editor, then reload this page.
    </div>
  );
}

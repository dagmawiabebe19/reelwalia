import { AdminDateRangeForm } from "@/components/admin/AdminDateRangeForm";
import { requireAdmin } from "@/lib/admin";
import { formatRangeFormInputs, parseAnalyticsRange } from "@/lib/admin/analytics-range";
import { FUNNEL_STAGES, loadFunnel } from "@/lib/admin/funnel-stats";
import { listAnalyticsSeries } from "@/lib/admin/series-analytics";
import { parseTrafficSourceFilter } from "@/lib/traffic-source";

type SearchParams = {
  preset?: string;
  from?: string;
  to?: string;
  source?: string;
  seriesId?: string;
};

const UUID = /^[0-9a-f-]{36}$/i;

export default async function AdminFunnelPage(props: { searchParams: Promise<SearchParams> }) {
  const searchParams = await props.searchParams;
  await requireAdmin();
  const range = parseAnalyticsRange(searchParams);
  const { from, to } = formatRangeFormInputs(range, searchParams);
  const source = parseTrafficSourceFilter(searchParams.source);
  const seriesId = UUID.test(searchParams.seriesId ?? "") ? searchParams.seriesId : null;
  const [series, { table, error }] = await Promise.all([
    listAnalyticsSeries(),
    loadFunnel(range, { source, seriesId }),
  ]);
  const total = table?.countries.find((c) => c.country === "ALL");
  const started = total?.counts.started?.viewers ?? 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Purchase funnel</h1>
        <p className="mt-1 text-sm text-white/60">
          {range.label}. Viewer totals only. Your admin account is excluded.
        </p>
      </div>

      <AdminDateRangeForm preset={range.preset} from={from} to={to} sourceFilter={source}>
        <label className="block space-y-1.5">
          <span className="rw-form-label">Show</span>
          <select
            name="seriesId"
            defaultValue={seriesId ?? ""}
            className="w-full rounded-lg border border-white/[0.12] bg-black px-3 py-2 text-sm text-white"
          >
            <option value="">All shows</option>
            {series.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
      </AdminDateRangeForm>

      {error === "not_applied" && (
        <p className="rw-admin-panel text-sm text-amber-200">
          Not recording yet. Run migration 041_funnel_events.sql in the Platform SQL Editor.
        </p>
      )}
      {error === "failed" && (
        <p className="rw-admin-panel text-sm text-red-300">
          The totals could not be loaded. This is an error, not zero activity.
        </p>
      )}

      {table && (
        <>
          <div className="rw-admin-panel overflow-x-auto">
            <table className="w-full min-w-[420px] text-left text-sm text-white">
              <thead className="text-white/60">
                <tr>
                  <th className="py-2 font-medium">Step</th>
                  <th className="py-2 text-right font-medium">Viewers</th>
                  <th className="py-2 text-right font-medium">Times</th>
                  <th className="py-2 text-right font-medium">Of those who pressed play</th>
                </tr>
              </thead>
              <tbody>
                {FUNNEL_STAGES.map(({ key, label }) => {
                  const count = total?.counts[key];
                  return (
                    <tr key={key} className="border-t border-white/[0.08]">
                      <td className="py-2">{label}</td>
                      <td className="py-2 text-right tabular-nums">{count?.viewers ?? 0}</td>
                      <td className="py-2 text-right tabular-nums">{count?.events ?? 0}</td>
                      <td className="py-2 text-right tabular-nums">
                        {started ? `${(((count?.viewers ?? 0) / started) * 100).toFixed(1)}%` : "n/a"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="rw-admin-panel overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm text-white">
              <thead className="text-white/60">
                <tr>
                  <th className="py-2 pr-4 font-medium">Country</th>
                  {FUNNEL_STAGES.map(({ key, label }) => (
                    <th key={key} className="px-2 py-2 text-right font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.countries
                  .filter((c) => c.country !== "ALL")
                  .map(({ country, counts }) => (
                    <tr key={country} className="border-t border-white/[0.08]">
                      <td className="py-2 pr-4">{country === "unknown" ? "Unknown" : country}</td>
                      {FUNNEL_STAGES.map(({ key }) => (
                        <td key={key} className="px-2 py-2 text-right tabular-nums">
                          {counts[key]?.viewers ?? 0}
                        </td>
                      ))}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          <p className="text-xs leading-relaxed text-white/50">
            Paywall, 10-second and checkout steps count from the day migration 041 was applied.
            10-second views come from the new player only. Unknown-country plays from 20 and 21
            December 2026 are probably automated tests. Someone who signs up midway can count once
            as a guest and once as a member.
          </p>
        </>
      )}
    </div>
  );
}

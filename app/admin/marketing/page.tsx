import Link from "next/link";
import { makeAds, makeCampaign, makePosts, moreLikeThis, reviewAd, reviewCampaign, reviewPartner, reviewPost, saveSettings, searchPartners } from "@/app/admin/marketing/actions";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { ActionForm, CopyButton, RefreshWhile, Submit } from "@/components/admin/marketing/ActionForm";
import { Assistant } from "@/components/admin/marketing/Assistant";
import { requireAdmin } from "@/lib/admin";
import { spentTodayUsd } from "@/lib/marketing/ai";
import { AD_KINDS, isMarket, judgeResults, LANGUAGE_NAMES, MARKETS, trackedLink } from "@/lib/marketing/config";
import { failStaleRenders, videoLink } from "@/lib/marketing/render";
import { check, db, loadResults, loadSettings, loadShows, NotAppliedError, type MarketingSettings, type ShowSummary } from "@/lib/marketing/store";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const maxDuration = 300;

const TABS = [
  ["today", "Today"],
  ["approve", "Approve"],
  ["calendar", "Calendar"],
  ["campaigns", "Campaigns"],
  ["partners", "Partners"],
  ["settings", "Settings"],
] as const;
type Tab = (typeof TABS)[number][0];

const place = (code: string) => (isMarket(code) ? MARKETS[code].name : code);
const money = (n: number) => `$${n.toFixed(2)}`;
const localInput = (iso: string, country: string) => new Date(Date.parse(iso) + (isMarket(country) ? MARKETS[country].utcOffset : 0) * 3_600_000).toISOString().slice(0, 16);
const localDay = (iso: string, country: string) =>
  new Date(Date.parse(iso) + (isMarket(country) ? MARKETS[country].utcOffset : 0) * 3_600_000).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const withTags = (body: string, tags: string[], link: string) => [body, tags.map((t) => `#${t}`).join(" "), link].filter(Boolean).join("\n\n");

function Country({ settings }: { settings: MarketingSettings }) {
  return (
    <label className="block space-y-1.5">
      <span className="rw-form-label">Country</span>
      <select name="country" className="rw-form-select min-h-12" defaultValue={settings.countries[0]}>
        {settings.countries.map((c) => (
          <option key={c} value={c}>
            {MARKETS[c].name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Show({ shows }: { shows: ShowSummary[] }) {
  return (
    <label className="block space-y-1.5">
      <span className="rw-form-label">Show</span>
      <select name="seriesId" className="rw-form-select min-h-12">
        {shows.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
    </label>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-base text-zinc-300">{children}</p>;
const H2 = ({ children }: { children: React.ReactNode }) => <h2 className="mb-4 text-xl font-bold text-white">{children}</h2>;

async function Today({ settings, shows }: { settings: MarketingSettings; shows: ShowSummary[] }) {
  const [messages, results, runs, spent] = await Promise.all([
    db().from("marketing_messages").select("role,content").order("id", { ascending: false }).limit(10),
    loadResults(),
    db().from("marketing_runs").select("kind,day,summary").order("created_at", { ascending: false }).limit(1),
    spentTodayUsd(),
  ]);
  const run = (check(runs) as any[])[0];
  const sum = (key: "visitors" | "viewers" | "paywall" | "payers") => results.reduce((n, r) => n + r[key], 0);
  return (
    <div className="space-y-10">
      <Assistant initial={(check(messages) as any[]).reverse()} />
      {run?.summary && (
        <section>
          <H2>{run.kind === "weekly" ? "Weekly review" : "Morning brief"}, {run.day}</H2>
          <p className="max-w-[65ch] whitespace-pre-line text-base text-zinc-200">{run.summary}</p>
        </section>
      )}
      <section>
        <H2>What the links from here brought in</H2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          {([["New subscribers", sum("payers")], ["Visitors", sum("visitors")], ["Started watching", sum("viewers")], ["Reached subscribe screen", sum("paywall")]] as const).map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-zinc-300">{label}</dt>
              <dd className="text-3xl font-bold tabular-nums text-white">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 max-w-[65ch] text-sm text-zinc-300">Your own and team activity is excluded. A visitor counts for the first link they ever used, so this does not prove the ad caused the sale.</p>
      </section>
      <section>
        <H2>Make videos from an episode</H2>
        <ActionForm action={makeAds}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Show shows={shows} />
            <Country settings={settings} />
            <label className="block space-y-1.5">
              <span className="rw-form-label">Type</span>
              <select name="kind" className="rw-form-select min-h-12">
                {Object.entries(AD_KINDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="rw-form-label">Language</span>
              <select name="language" className="rw-form-select min-h-12">
                <option value="">Country’s main language</option>
                {Object.entries(LANGUAGE_NAMES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <Submit wait="Choosing scenes…">Make 5 versions</Submit>
            <p className="text-sm text-zinc-300">Usually under $0.15. AI used today: {money(spent)} of {money(settings.daily_ai_usd)}.</p>
          </div>
        </ActionForm>
      </section>
    </div>
  );
}

async function AdCard({ ad }: { ad: any }) {
  const video = ad.render_status === "ready" && ad.video_path ? await videoLink(ad.video_path) : null;
  const download = video ? await videoLink(ad.video_path, `${ad.series.slug}-${ad.country}-${ad.code}.mp4`) : null;
  return (
    <li className="grid gap-5 rounded-xl border border-white/10 p-4 sm:grid-cols-[13rem_1fr] sm:p-5">
      <div className="aspect-[9/16] w-full max-w-[13rem] overflow-hidden rounded-lg bg-zinc-900">
        {video ? (
          // Captions are part of the picture in these ads.
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video src={`${video}#t=1`} controls playsInline preload="metadata" className="h-full w-full object-cover" />
        ) : (
          <p className="flex h-full items-center justify-center p-4 text-center text-sm text-zinc-300">{ad.render_status === "failed" ? ad.render_error : ad.render_status === "rendering" ? "Cutting the video…" : "Not cut yet"}</p>
        )}
      </div>
      <div className="min-w-0 space-y-4">
        <div>
          <h3 className="text-lg font-bold text-white">{ad.series.title}</h3>
          <p className="text-sm text-zinc-300">
            {place(ad.country)}, {LANGUAGE_NAMES[ad.language]}. {AD_KINDS[ad.kind as keyof typeof AD_KINDS]?.label ?? ad.kind}, {Math.round(ad.duration_seconds ?? 0)} seconds.
          </p>
        </div>
        {ad.why && <p className="max-w-[60ch] text-base text-zinc-200">{ad.why}</p>}
        <ActionForm action={reviewAd} className="space-y-3">
          <input type="hidden" name="id" value={ad.id} />
          <label className="block space-y-1.5">
            <span className="rw-form-label">Words at the start of the video</span>
            <input name="hook" lang={ad.language} defaultValue={ad.hook} maxLength={80} className="rw-form-input" />
          </label>
          <label className="block space-y-1.5">
            <span className="rw-form-label">Post text</span>
            <textarea name="caption" lang={ad.language} defaultValue={ad.caption} maxLength={900} rows={3} className="rw-form-input" />
          </label>
          <div className="flex flex-wrap gap-2">
            {ad.status === "needs_review" && video && <Submit value="approve">Approve</Submit>}
            {ad.render_status !== "rendering" && (!video || ad.status === "needs_review") && <Submit value="retry" secondary={Boolean(video)}>Cut again</Submit>}
            <Submit value="save" secondary>Save changes</Submit>
            {ad.status === "needs_review" ? <Submit value="reject" secondary>Reject</Submit> : <Submit value="pause" secondary>Pause</Submit>}
            {download && (
              <a href={download} className="rw-btn-secondary">
                Download
              </a>
            )}
          </div>
        </ActionForm>
        <ActionForm action={moreLikeThis}>
          <input type="hidden" name="id" value={ad.id} />
          <Submit secondary wait="Choosing scenes…">Make 3 more like this</Submit>
        </ActionForm>
      </div>
    </li>
  );
}

function PostCard({ post }: { post: any }) {
  const link = trackedLink(post.marketing_creatives?.code ?? post.code);
  return (
    <li className="rounded-xl border border-white/10 p-4 sm:p-5">
      <h3 className="text-lg font-bold text-white">{post.kind}{post.series?.title ? `: ${post.series.title}` : ""}</h3>
      <p className="text-sm text-zinc-300">
        {place(post.country)}, {LANGUAGE_NAMES[post.language]}, {({ instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube" } as Record<string, string>)[post.platform]}
      </p>
      {post.production_notes && <p className="mt-3 max-w-[65ch] text-base text-zinc-200">Picture: {post.production_notes}</p>}
      <ActionForm action={reviewPost} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={post.id} />
        <input type="hidden" name="country" value={post.country} />
        <label className="block space-y-1.5">
          <span className="rw-form-label">Title</span>
          <input name="title" lang={post.language} defaultValue={post.title} maxLength={100} className="rw-form-input" />
        </label>
        <label className="block space-y-1.5">
          <span className="rw-form-label">Text</span>
          <textarea name="body" lang={post.language} defaultValue={post.body} rows={4} maxLength={1500} className="rw-form-input" />
        </label>
        <label className="block max-w-xs space-y-1.5">
          <span className="rw-form-label">When, in {place(post.country)} time</span>
          <input type="datetime-local" name="when" defaultValue={post.scheduled_for ? localInput(post.scheduled_for, post.country) : ""} className="rw-form-input [color-scheme:dark]" />
        </label>
        {post.status === "approved" && (
          <label className="block space-y-1.5">
            <span className="rw-form-label">Link to the published post (optional)</span>
            <input name="url" type="url" className="rw-form-input" placeholder="https://" />
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          {post.status === "needs_review" ? <Submit value="approve">Approve</Submit> : <Submit value="posted">Mark as posted</Submit>}
          {post.status === "approved" && <CopyButton text={withTags(post.body, post.hashtags, link)}>Copy text and link</CopyButton>}
          <Submit value="save" secondary>Save changes</Submit>
          <Submit value="reject" secondary>{post.status === "approved" ? "Remove" : "Reject"}</Submit>
        </div>
      </ActionForm>
    </li>
  );
}

async function Approve({ settings }: { settings: MarketingSettings }) {
  const [ads, posts] = await Promise.all([
    db().from("marketing_creatives").select("*, series(title,slug)").eq("status", "needs_review").order("created_at", { ascending: false }).limit(20),
    db().from("marketing_posts").select("*, series(title), marketing_creatives(code)").eq("status", "needs_review").order("scheduled_for").limit(30),
  ]);
  const adRows = check(ads) as any[];
  const postRows = check(posts) as any[];
  return (
    <div className="space-y-12">
      <RefreshWhile active={adRows.some((a) => a.render_status === "rendering")} />
      <section>
        <H2>Videos</H2>
        {adRows.length ? <ul className="space-y-5">{adRows.map((ad) => <AdCard key={ad.id} ad={ad} />)}</ul> : <Empty>No videos are waiting. Make some on the Today tab.</Empty>}
      </section>
      <section>
        <H2>Posts</H2>
        {postRows.length ? <ul className="space-y-5">{postRows.map((p) => <PostCard key={p.id} post={p} />)}</ul> : <Empty>No posts are waiting.</Empty>}
        <ActionForm action={makePosts} className="mt-6">
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-56"><Country settings={settings} /></div>
            <Submit secondary wait="Writing…">Write 5 posts</Submit>
          </div>
        </ActionForm>
      </section>
    </div>
  );
}

async function Calendar() {
  const [posts, ads] = await Promise.all([
    db().from("marketing_posts").select("*, series(title), marketing_creatives(code)").eq("status", "approved").order("scheduled_for").limit(60),
    db().from("marketing_creatives").select("*, series(title,slug)").eq("status", "approved").order("updated_at", { ascending: false }).limit(12),
  ]);
  const rows = check(posts) as any[];
  const adRows = check(ads) as any[];
  return (
    <div className="space-y-12">
      <p className="max-w-[65ch] text-base text-zinc-200">Instagram, Facebook, TikTok and YouTube are not connected yet, so nothing goes out by itself. On the day, download the video, copy the text, post it, then mark it as posted.</p>
      <section>
        <H2>Coming up</H2>
        {rows.length ? (
          <ul className="space-y-8">
            {rows.map((p) => (
              <li key={p.id}>
                <h3 className="mb-2 text-base font-bold text-brand-gold">{p.scheduled_for ? localDay(p.scheduled_for, p.country) : "No date"}</h3>
                <ul><PostCard post={p} /></ul>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Nothing is scheduled. Approve a video or a post first.</Empty>
        )}
      </section>
      <section>
        <H2>Approved videos</H2>
        {adRows.length ? <ul className="space-y-5">{adRows.map((ad) => <AdCard key={ad.id} ad={ad} />)}</ul> : <Empty>None yet.</Empty>}
      </section>
    </div>
  );
}

async function Campaigns({ settings, shows }: { settings: MarketingSettings; shows: ShowSummary[] }) {
  const [campaigns, results, ads] = await Promise.all([
    db().from("marketing_campaigns").select("*, series(title)").neq("status", "rejected").order("created_at", { ascending: false }).limit(20),
    loadResults(),
    db().from("marketing_creatives").select("code,hook,country,concept_id,language,series(title)").eq("status", "approved").order("created_at", { ascending: false }).limit(100),
  ]);
  const rows = check(campaigns) as any[];
  const adRows = check(ads) as any[];
  const byCode = new Map(results.map((r) => [r.code, r]));
  const groups = [...new Set(adRows.map((a) => a.concept_id))].map((c) => adRows.filter((a) => a.concept_id === c));
  return (
    <div className="space-y-12">
      <section>
        <H2>Plan a campaign</H2>
        <ActionForm action={makeCampaign}>
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-56"><Country settings={settings} /></div>
            <div className="w-64"><Show shows={shows} /></div>
            <Submit wait="Planning…">Plan it</Submit>
          </div>
        </ActionForm>
        {rows.length > 0 && (
          <ul className="mt-8 space-y-5">
            {rows.map((c) => (
              <li key={c.id} className="space-y-4 rounded-xl border border-white/10 p-4 sm:p-5">
                <div>
                  <h3 className="text-lg font-bold text-white">{c.name}</h3>
                  <p className="text-sm text-zinc-300">
                    {place(c.country)}, {c.series?.title}. {money(Number(c.plan.daily_budget_usd))} a day for {c.plan.days} days, {money(Number(c.budget_usd))} in total. {({ needs_review: "Waiting for you.", approved: "Approved.", paused: "Paused.", ended: "Ended." } as Record<string, string>)[c.status]}
                  </p>
                </div>
                <dl className="max-w-[65ch] space-y-3 text-base text-zinc-200">
                  {([["Audience", c.audience], ["What it tests", c.hypothesis], ["Stop when", c.plan.stop_rule]] as const).map(([k, v]) => (
                    <div key={k}>
                      <dt className="font-bold text-white">{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                <details>
                  <summary className="min-h-11 cursor-pointer text-base font-semibold text-brand-gold">Ad text and targeting</summary>
                  <div className="mt-2 space-y-4 text-base text-zinc-200">
                    {([["Targeting", c.plan.targeting], ["Headlines", c.plan.headlines], ["Ad texts", c.plan.primary_texts], ["Free posts to support it", c.plan.organic_ideas]] as [string, string[]][]).map(([k, v]) => (
                      <div key={k}>
                        <h4 className="font-bold text-white">{k}</h4>
                        <ul className="list-disc space-y-1 pl-5">{(v ?? []).map((x, i) => <li key={i}>{x}</li>)}</ul>
                      </div>
                    ))}
                  </div>
                </details>
                <ActionForm action={reviewCampaign}>
                  <input type="hidden" name="id" value={c.id} />
                  <div className="flex flex-wrap gap-2">
                    {c.status !== "approved" && c.status !== "ended" && <Submit value="approve">Approve {money(Number(c.budget_usd))}</Submit>}
                    {c.status === "needs_review" && <Submit value="reject" secondary>Reject</Submit>}
                    {c.status === "approved" && <Submit value="pause" secondary>Pause</Submit>}
                    {(c.status === "approved" || c.status === "paused") && <Submit value="end" secondary>End</Submit>}
                  </div>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <H2>Which opening brings subscribers</H2>
        {groups.length ? (
          <ul className="space-y-8">
            {groups.map((group) => {
              const verdict = judgeResults(group.map((a) => ({ code: a.code, visitors: byCode.get(a.code)?.visitors ?? 0, payers: byCode.get(a.code)?.payers ?? 0 })));
              return (
                <li key={group[0].concept_id}>
                  <h3 className="text-base font-bold text-white">{group[0].series.title}, {place(group[0].country)}</h3>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[34rem] text-left text-base">
                      <thead className="text-sm text-zinc-300">
                        <tr>{["Opening words", "Visitors", "Watched", "Subscribers", "Ad link"].map((h) => <th key={h} className="py-2 pr-4 font-normal">{h}</th>)}</tr>
                      </thead>
                      <tbody>
                        {group.map((a) => (
                          <tr key={a.code} className="border-t border-white/10">
                            <td className="py-3 pr-4 text-white" lang={a.language}>{a.hook}{verdict.winner === a.code && <span className="ml-2 font-bold text-brand-gold">Leading</span>}</td>
                            <td className="pr-4 tabular-nums">{byCode.get(a.code)?.visitors ?? 0}</td>
                            <td className="pr-4 tabular-nums">{byCode.get(a.code)?.viewers ?? 0}</td>
                            <td className="pr-4 tabular-nums">{byCode.get(a.code)?.payers ?? 0}</td>
                            <td className="py-2"><CopyButton text={trackedLink(a.code, true)}>Copy</CopyButton></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-2 max-w-[65ch] text-sm text-zinc-300">{verdict.message}</p>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>Approve at least two versions of a video, then use each one’s own link in its ad.</Empty>
        )}
      </section>
    </div>
  );
}

async function Partners({ settings }: { settings: MarketingSettings }) {
  const [partners, results] = await Promise.all([
    db().from("marketing_partners").select("*").neq("status", "rejected").order("created_at", { ascending: false }).limit(60),
    loadResults(),
  ]);
  const rows = check(partners) as any[];
  const byCode = new Map(results.map((r) => [r.code, r]));
  return (
    <div className="space-y-10">
      <section>
        <H2>Find creators and pages</H2>
        <ActionForm action={searchPartners}>
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-56"><Country settings={settings} /></div>
            <label className="block w-72 max-w-full space-y-1.5">
              <span className="rw-form-label">Kind of creator (optional)</span>
              <input name="niche" maxLength={200} className="rw-form-input min-h-12" placeholder="Film reviewers, history pages" />
            </label>
            <Submit wait="Searching the web…">Find 10</Submit>
          </div>
        </ActionForm>
        <p className="mt-3 text-sm text-zinc-300">Usually under $0.50. Public pages only. Nothing is ever sent for you.</p>
      </section>
      {rows.length ? (
        <ul className="space-y-5">
          {rows.map((p) => (
            <li key={p.id} className="space-y-3 rounded-xl border border-white/10 p-4 sm:p-5">
              <div>
                <h3 className="text-lg font-bold text-white">{p.name}</h3>
                <p className="text-sm text-zinc-300">{p.platform}, {place(p.country)}. {({ needs_review: "Waiting for you.", approved: "Approved, not contacted.", contacted: "Contacted.", partner: "Partner." } as Record<string, string>)[p.status]} Subscribers brought in: {byCode.get(p.code)?.payers ?? 0}.</p>
              </div>
              <p className="max-w-[65ch] text-base text-zinc-200">{p.audience} {p.why} {p.approach}</p>
              <p className="flex flex-wrap gap-x-5 text-base">
                <a href={p.profile_url} target="_blank" rel="noreferrer nofollow" className="inline-flex min-h-11 items-center text-brand-gold underline underline-offset-4">Their page</a>
                <a href={p.source_url} target="_blank" rel="noreferrer nofollow" className="inline-flex min-h-11 items-center text-brand-gold underline underline-offset-4">Where this was found</a>
                {p.public_contact && <span className="inline-flex min-h-11 items-center break-all text-zinc-200">{p.public_contact}</span>}
              </p>
              <ActionForm action={reviewPartner} className="space-y-3">
                <input type="hidden" name="id" value={p.id} />
                <label className="block space-y-1.5">
                  <span className="rw-form-label">Message</span>
                  <textarea name="proposal" defaultValue={p.proposal} rows={6} maxLength={1500} className="rw-form-input" />
                </label>
                <div className="flex flex-wrap gap-2">
                  {p.status === "needs_review" && <Submit value="approved">Approve</Submit>}
                  {p.status === "approved" && <Submit value="contacted">I sent it</Submit>}
                  {p.status === "contacted" && <Submit value="partner">They said yes</Submit>}
                  {p.status !== "needs_review" && <CopyButton text={p.proposal}>Copy message</CopyButton>}
                  {p.status !== "needs_review" && <CopyButton text={trackedLink(p.code)}>Copy their link</CopyButton>}
                  <Submit value="rejected" secondary>Remove</Submit>
                </div>
              </ActionForm>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No partners yet.</Empty>
      )}
    </div>
  );
}

const Tick = ({ name, value, on, children }: { name: string; value?: string; on: boolean; children: React.ReactNode }) => (
  <label className="flex min-h-11 items-center gap-3 text-base text-white">
    <input type="checkbox" name={name} value={value} defaultChecked={on} className="h-5 w-5 accent-[#F5A524]" />
    {children}
  </label>
);

async function Settings({ settings }: { settings: MarketingSettings }) {
  const [shows, spent] = await Promise.all([loadShows({ ...settings, series_ids: [] }), spentTodayUsd()]);
  const field = (name: string, label: string, value: number, step: string, help: string) => (
    <label className="block max-w-sm space-y-1.5">
      <span className="rw-form-label">{label}</span>
      <input name={name} type="number" step={step} min="0" defaultValue={value} className="rw-form-input min-h-12" />
      <span className="block text-sm text-zinc-300">{help}</span>
    </label>
  );
  return (
    <div className="space-y-12">
      <ActionForm action={saveSettings} className="space-y-8">
        <div>
          <Tick name="ai_enabled" on={settings.ai_enabled}>AI is on</Tick>
          <Tick name="automations_enabled" on={settings.automations_enabled}>Prepare new work every morning and every Monday</Tick>
          <p className="max-w-[65ch] text-sm text-zinc-300">Automatic work stops at Approve. It runs at 7:00 in Mexico City, 16:00 in Nairobi.</p>
        </div>
        {field("daily_ai_usd", "Most the AI may cost per day, in dollars", settings.daily_ai_usd, "0.5", `Used today: ${money(spent)}. Everything stops at this limit.`)}
        {field("monthly_ad_limit_usd", "Most you will spend on ads per month, in dollars", settings.monthly_ad_limit_usd, "1", "Campaigns above this can’t be approved. Also set the same limit in Meta, because ReelWalia can’t stop Meta from here yet.")}
        {field("max_episode", "Last episode ads may use", settings.max_episode, "1", "Wedded To The Enemy never goes past episode 4, whatever you enter.")}
        <fieldset>
          <legend className="mb-1 text-base font-bold text-white">Countries</legend>
          {Object.entries(MARKETS).map(([code, m]) => <Tick key={code} name="countries" value={code} on={settings.countries.includes(code as never)}>{m.name}</Tick>)}
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-base font-bold text-white">Shows to promote</legend>
          {shows.map((s) => (
            <div key={s.id}>
              <input type="hidden" name="allSeries" value={s.id} />
              <Tick name="series" value={s.id} on={!settings.series_ids.length || settings.series_ids.includes(s.id)}>{s.title}</Tick>
            </div>
          ))}
        </fieldset>
        <Submit>Save settings</Submit>
      </ActionForm>
      <section>
        <H2>Not connected yet</H2>
        <ul className="max-w-[65ch] list-disc space-y-2 pl-5 text-base text-zinc-200">
          <li>Instagram and Facebook posting: a Meta developer app with approved publishing permission</li>
          <li>Instagram and Facebook ads: access to your Meta ad account</li>
          <li>TikTok posting: an approved TikTok developer app</li>
          <li>YouTube posting: a Google Cloud project with your channel’s permission</li>
          <li>Email: a Resend account and a way for viewers to agree to marketing email</li>
        </ul>
      </section>
    </div>
  );
}

export default async function AdminMarketingPage(props: { searchParams: Promise<{ tab?: string }> }) {
  await requireAdmin();
  const { tab: raw } = await props.searchParams;
  const tab: Tab = TABS.find(([t]) => t === raw)?.[0] ?? "today";
  let settings: MarketingSettings;
  let shows: ShowSummary[];
  let waiting = 0;
  try {
    settings = await loadSettings();
    await failStaleRenders();
    const [list, ads, posts] = await Promise.all([
      loadShows(settings),
      db().from("marketing_creatives").select("id", { count: "exact", head: true }).eq("status", "needs_review"),
      db().from("marketing_posts").select("id", { count: "exact", head: true }).eq("status", "needs_review"),
    ]);
    shows = list;
    waiting = (ads.count ?? 0) + (posts.count ?? 0);
  } catch (error) {
    if (!(error instanceof NotAppliedError)) throw error;
    return (
      <div>
        <AdminPageHeader title="Marketing" />
        <p className="max-w-[65ch] text-base text-zinc-200">One step is left: run 045_growth_engine.sql in the Supabase SQL Editor, then reload this page.</p>
      </div>
    );
  }
  return (
    <div>
      <AdminPageHeader title="Marketing" />
      <nav aria-label="Marketing" className="mb-8 flex gap-1 overflow-x-auto border-b border-white/10">
        {TABS.map(([key, label]) => (
          <Link key={key} href={`/admin/marketing?tab=${key}`} aria-current={tab === key ? "page" : undefined} className={`flex min-h-12 shrink-0 items-center border-b-2 px-4 text-base font-semibold ${tab === key ? "border-brand-gold text-white" : "border-transparent text-zinc-300 hover:text-white"}`}>
            {label}
            {key === "approve" && waiting > 0 && <span className="ml-2 rounded-full bg-brand-gold px-2 text-sm font-bold text-brand-ink">{waiting}</span>}
          </Link>
        ))}
      </nav>
      {tab === "today" && <Today settings={settings} shows={shows} />}
      {tab === "approve" && <Approve settings={settings} />}
      {tab === "calendar" && <Calendar />}
      {tab === "campaigns" && <Campaigns settings={settings} shows={shows} />}
      {tab === "partners" && <Partners settings={settings} />}
      {tab === "settings" && <Settings settings={settings} />}
    </div>
  );
}

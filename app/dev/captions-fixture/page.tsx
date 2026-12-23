import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { CaptionsFixtureClient } from "./CaptionsFixtureClient";

export const dynamic = "force-dynamic";

/**
 * Admin Captions page rendered from simulated progress for screenshots and UI
 * checks. Only on localhost with ADMIN_TEST_FIXTURES=1 — 404 everywhere else.
 */
export default async function CaptionsFixturePage(
  props: {
    searchParams: Promise<{ scenario?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const host = (await headers()).get("host") ?? "";
  if (process.env.ADMIN_TEST_FIXTURES !== "1" || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
    notFound();
  }
  return <CaptionsFixtureClient scenario={searchParams.scenario === "finished" ? "finished" : "live"} />;
}

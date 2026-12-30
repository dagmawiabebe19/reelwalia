import type { Metadata } from "next";
import { RegionalConfirm } from "@/components/pricing/RegionalConfirm";

export const metadata: Metadata = { title: "ReelWalia Premium", robots: { index: false } };

export default async function SubscribeConfirmPage(props: { searchParams: Promise<{ session_id?: string }> }) {
  const { session_id: sessionId } = await props.searchParams;
  return <RegionalConfirm sessionId={sessionId ?? ""} />;
}

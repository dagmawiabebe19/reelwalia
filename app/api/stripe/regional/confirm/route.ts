import { NextResponse } from "next/server";
import { confirmRegionalCheckout } from "@/lib/stripe/regional-checkout";
import { getStripe } from "@/lib/stripe/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { sessionId?: unknown; acceptStandard?: unknown };
    if (typeof body.sessionId !== "string") {
      return NextResponse.json({ status: "invalid" }, { status: 400 });
    }
    const {
      data: { user },
    } = await createClient().auth.getUser();
    const result = await confirmRegionalCheckout({
      stripe: getStripe(),
      sessionId: body.sessionId,
      acceptStandard: body.acceptStandard === true,
      signedInUserId: user?.id ?? null,
    });
    return NextResponse.json(result, { status: result.status === "invalid" ? 400 : 200 });
  } catch (err) {
    console.error("[stripe] regional confirm failed:", err);
    return NextResponse.json({ status: "error" }, { status: 500 });
  }
}

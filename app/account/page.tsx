import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { ChapaRenewButtons } from "@/components/account/ChapaRenewButtons";
import { MpesaRenewButtons } from "@/components/account/MpesaRenewButtons";
import { ManageSubscriptionButton } from "@/components/account/ManageSubscriptionButton";
import { Footer } from "@/components/layout/Footer";
import { TopNav } from "@/components/layout/TopNav";
import { Card } from "@/components/ui/Card";
import { signOut } from "@/app/account/actions";
import { getViewerAccess } from "@/lib/payments/access";
import { getPaymentAvailability, resolvePaywallPayments } from "@/lib/payments/availability";
import { mpesaRenewalDue } from "@/lib/payments/access-rules";
import { maybeSendMpesaRenewalReminder } from "@/lib/payments/mpesa/reminder";
import { createClient } from "@/lib/supabase/server";

interface AccountPageProps {
  searchParams: { subscribed?: string };
}

export const metadata: Metadata = {
  title: "Account — ReelWalia",
  description: "Manage your ReelWalia profile and subscription.",
};

export default async function AccountPage({ searchParams }: AccountPageProps) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/auth/sign-in?redirect=/account");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "display_name, avatar_url, subscription_plan, subscription_status, current_period_end"
    )
    .eq("id", user.id)
    .maybeSingle();

  const displayName =
    profile?.display_name ??
    user.user_metadata?.full_name ??
    user.email?.split("@")[0] ??
    "Viewer";

  const access = await getViewerAccess(user.id);
  // RLS limits this to the viewer's own rows; before migration 042 it returns nothing.
  const { data: passRows } = await supabase
    .from("series_passes")
    .select("id, series:series_id(title, slug)")
    .is("refunded_at", null);
  const passes = (passRows ?? []).flatMap((row) => row.series ?? []) as {
    title: string;
    slug: string;
  }[];
  const isActive = access.stripe.active && !access.stripe.canceledWithTimeLeft;
  const stripeAccessUntil =
    access.stripe.canceledWithTimeLeft && access.stripe.periodEnd
      ? new Date(access.stripe.periodEnd)
      : null;
  const chapaEnd = access.chapa.periodEnd ? new Date(access.chapa.periodEnd) : null;
  const mpesaEnd = access.mpesa.periodEnd ? new Date(access.mpesa.periodEnd) : null;
  const mpesaDue = mpesaRenewalDue({
    active: access.mpesa.active,
    periodEnd: access.mpesa.periodEnd,
  });
  const { mpesaPlans } = resolvePaywallPayments();
  if (mpesaDue) {
    await maybeSendMpesaRenewalReminder({
      userId: user.id,
      email: user.email,
      passId: access.mpesa.passId,
      periodEnd: access.mpesa.periodEnd,
      active: access.mpesa.active,
    });
  }
  const formatDate = (d: Date) =>
    d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const justSubscribed = searchParams.subscribed === "true";

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
        <h1 className="font-display text-3xl uppercase">Account</h1>
        <p className="mt-2 text-sm text-gray-400">Manage your ReelWalia profile.</p>

        {justSubscribed && (
          <p className="mt-4 rounded-lg border border-obsidian-red/30 bg-obsidian-red/10 px-4 py-3 text-sm text-obsidian-red">
            Subscription activated! Enjoy full access to every series.
          </p>
        )}

        <Card className="mt-8 p-4 sm:p-6">
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
            {profile?.avatar_url || user.user_metadata?.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profile?.avatar_url ?? user.user_metadata?.avatar_url}
                alt={`${displayName} avatar`}
                className="h-16 w-16 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-obsidian-red text-xl font-semibold">
                {displayName.charAt(0).toUpperCase()}
              </span>
            )}
            <div>
              <p className="text-lg font-semibold">{displayName}</p>
              <p className="text-sm text-gray-400">{user.email}</p>
            </div>
          </div>
        </Card>

        <Card className="mt-4 p-4 sm:p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
            Subscription
          </h2>
          <p className="mt-2 capitalize">
            Plan: {profile?.subscription_plan ?? "free"}
          </p>
          <p className="text-sm capitalize text-gray-400">
            Status: {profile?.subscription_status ?? "none"}
          </p>
          {profile?.current_period_end && isActive && (
            <p className="mt-1 text-xs text-gray-500">
              Renews{" "}
              {new Date(profile.current_period_end).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </p>
          )}
          {stripeAccessUntil && (
            <p className="mt-1 text-xs text-gray-500">
              Canceled — you keep access until {formatDate(stripeAccessUntil)}
            </p>
          )}
          {isActive && <ManageSubscriptionButton />}
          {!isActive &&
            !stripeAccessUntil &&
            !access.chapa.active &&
            !chapaEnd &&
            !access.mpesa.active &&
            !mpesaEnd && (
            <p className="mt-4 text-xs text-gray-500">
              Subscribe from any locked episode to unlock the full catalog.
            </p>
          )}
        </Card>

        {passes.length > 0 && (
          <Card className="mt-4 p-4 sm:p-6">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
              Season passes
            </h2>
            <ul className="mt-2 space-y-1">
              {passes.map((pass) => (
                <li key={pass.slug}>
                  <Link href={`/series/${pass.slug}`} className="hover:underline">
                    {pass.title}, Season 1
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-gray-500">One payment. Nothing renews.</p>
          </Card>
        )}

        {mpesaDue && (
          <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            Your M-Pesa pass expires soon
            {mpesaEnd ? ` (${formatDate(mpesaEnd)})` : ""}. Renew now — one-time payment, does not
            auto-renew.
          </p>
        )}

        {(access.mpesa.active || mpesaEnd) && (
          <Card className="mt-4 p-4 sm:p-6">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
              M-Pesa pass
            </h2>
            {access.mpesa.active && mpesaEnd ? (
              <p className="mt-2">Active until {formatDate(mpesaEnd)}</p>
            ) : (
              <p className="mt-2">
                Ended{mpesaEnd ? ` on ${formatDate(mpesaEnd)}` : ""}
              </p>
            )}
            <p className="mt-1 text-xs text-gray-500">
              One-time payment. Does not auto-renew.{" "}
              {access.mpesa.active
                ? "Buying again adds time after your current end date."
                : "Renewing starts a new pass from today."}
            </p>
            {getPaymentAvailability().mpesa ? (
              <MpesaRenewButtons
                label={access.mpesa.active ? "Extend with M-Pesa" : "Renew with M-Pesa"}
                plans={mpesaPlans}
              />
            ) : (
              <p className="mt-4 text-xs text-gray-500">M-Pesa unavailable right now.</p>
            )}
          </Card>
        )}

        {(access.chapa.active || chapaEnd) && (
          <Card className="mt-4 p-4 sm:p-6">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
              Telebirr pass
            </h2>
            {access.chapa.active && chapaEnd ? (
              <p className="mt-2">Active until {formatDate(chapaEnd)}</p>
            ) : (
              <p className="mt-2">
                Ended{chapaEnd ? ` on ${formatDate(chapaEnd)}` : ""}
              </p>
            )}
            <p className="mt-1 text-xs text-gray-500">
              Telebirr passes don&apos;t renew automatically.{" "}
              {access.chapa.active
                ? "Buying again adds time after your current end date."
                : "Renewing starts a new pass from today."}
            </p>
            {getPaymentAvailability().chapa ? (
              <ChapaRenewButtons
                label={access.chapa.active ? "Extend with Telebirr" : "Renew with Telebirr"}
              />
            ) : (
              <p className="mt-4 text-xs text-gray-500">Telebirr unavailable right now.</p>
            )}
          </Card>
        )}

        <Card className="mt-4 p-4 sm:p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
            Library
          </h2>
          <p className="mt-3 text-sm text-gray-400">
            Watch history and saved series are coming soon. Keep watching — your
            progress is saved automatically while you stream.
          </p>
          <p className="mt-2 text-xs text-gray-500">Coming soon</p>
        </Card>

        <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center">
          <Link href="/" className="inline-flex min-h-11 items-center text-sm text-gray-400 hover:text-white">
            Back home
          </Link>
          <form action={signOut}>
            <button
              type="submit"
              className="inline-flex min-h-11 items-center text-sm text-obsidian-red hover:underline"
            >
              Sign out
            </button>
          </form>
        </div>
      </main>
      <Footer />
    </div>
  );
}

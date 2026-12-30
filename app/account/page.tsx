import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { ChapaRenewButtons } from "@/components/account/ChapaRenewButtons";
import { MpesaRenewButtons } from "@/components/account/MpesaRenewButtons";
import { ManageSubscriptionButton } from "@/components/account/ManageSubscriptionButton";
import { Footer } from "@/components/layout/Footer";
import { TopNav } from "@/components/layout/TopNav";
import { Card } from "@/components/ui/Card";
import { formatUsd } from "@/lib/stripe/plans";
import { getPricePaid } from "@/lib/stripe/price-paid";
import { signOut } from "@/app/account/actions";
import { getViewerAccess } from "@/lib/payments/access";
import { getPaymentAvailability, resolvePaywallPayments } from "@/lib/payments/availability";
import { mpesaRenewalDue } from "@/lib/payments/access-rules";
import { maybeSendMpesaRenewalReminder } from "@/lib/payments/mpesa/reminder";
import { createClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { LOCALE_TAGS } from "@/lib/i18n/config";

interface AccountPageProps {
  searchParams: Promise<{ subscribed?: string }>;
}

export function generateMetadata(): Metadata {
  const tr = getT();
  return {
    title: `${tr("Account")} — ReelWalia`,
    description: tr("Manage your ReelWalia profile and subscription."),
  };
}

export default async function AccountPage(props: AccountPageProps) {
  const searchParams = await props.searchParams;
  const tr = getT();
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
    tr("Viewer");

  const access = await getViewerAccess(user.id);
  const pricePaid = access.stripe.active ? await getPricePaid(user.id) : null;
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
    d.toLocaleDateString(LOCALE_TAGS[tr.locale], { month: "short", day: "numeric", year: "numeric" });
  const justSubscribed = searchParams.subscribed === "true";

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
        <h1 className="font-display text-3xl uppercase">{tr("Account")}</h1>
        <p className="mt-2 text-sm text-gray-400">{tr("Manage your ReelWalia profile.")}</p>

        {justSubscribed && (
          <p className="mt-4 rounded-lg border border-brand-gold/30 bg-brand-gold/10 px-4 py-3 text-sm text-brand-gold">
            {tr("Subscription activated! Enjoy full access to every series.")}
          </p>
        )}

        <Card className="mt-8 p-4 sm:p-6">
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
            {profile?.avatar_url || user.user_metadata?.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profile?.avatar_url ?? user.user_metadata?.avatar_url}
                alt={tr("{0} avatar", [displayName])}
                className="h-16 w-16 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-gold text-brand-ink text-xl font-semibold">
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
            {tr("Subscription")}
          </h2>
          <p className="mt-2 capitalize">
            {tr("Plan:")} {tr.maybe(profile?.subscription_plan ?? "free")}
          </p>
          <p className="text-sm capitalize text-gray-400">
            {tr("Status:")} {tr.maybe(profile?.subscription_status ?? "none")}
          </p>
          {pricePaid && (
            <p className="mt-1 text-sm" data-price-paid>
              {tr("Your price:")} {formatUsd(pricePaid.amountCents / 100)} USD{pricePaid.suffix ? tr.maybe(pricePaid.suffix) : ""}
            </p>
          )}
          {profile?.current_period_end && isActive && (
            <p className="mt-1 text-xs text-gray-500">
              {tr("Renews {0}", [formatDate(new Date(profile.current_period_end))])}
            </p>
          )}
          {stripeAccessUntil && (
            <p className="mt-1 text-xs text-gray-500">{tr("Canceled — you keep access until {0}", [formatDate(stripeAccessUntil)])}</p>
          )}
          {isActive && <ManageSubscriptionButton />}
          {!isActive &&
            !stripeAccessUntil &&
            !access.chapa.active &&
            !chapaEnd &&
            !access.mpesa.active &&
            !mpesaEnd && (
            <p className="mt-4 text-xs text-gray-500">
              {tr("Subscribe from any locked episode to unlock the full catalog.")}{" "}
              <Link href="/pricing" className="text-white underline underline-offset-4">
                {tr("Pricing")}
              </Link>
            </p>
          )}
        </Card>

        {mpesaDue && (
          <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
            {tr("Your M-Pesa pass expires soon")}
            {mpesaEnd ? ` (${formatDate(mpesaEnd)})` : ""}
            {". "}
            {tr("Renew now — one-time payment, does not auto-renew.")}
          </p>
        )}

        {(access.mpesa.active || mpesaEnd) && (
          <Card className="mt-4 p-4 sm:p-6">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
              {tr("M-Pesa pass")}
            </h2>
            {access.mpesa.active && mpesaEnd ? (
              <p className="mt-2">{tr("Active until {0}", [formatDate(mpesaEnd)])}</p>
            ) : (
              <p className="mt-2">
                {mpesaEnd ? tr("Ended on {0}", [formatDate(mpesaEnd)]) : tr("Ended")}
              </p>
            )}
            <p className="mt-1 text-xs text-gray-500">
              {tr("One-time payment. Does not auto-renew.")}{" "}
              {access.mpesa.active
                ? tr("Buying again adds time after your current end date.")
                : tr("Renewing starts a new pass from today.")}
            </p>
            {getPaymentAvailability().mpesa ? (
              <MpesaRenewButtons
                label={access.mpesa.active ? tr("Extend with M-Pesa") : tr("Renew with M-Pesa")}
                plans={mpesaPlans}
              />
            ) : (
              <p className="mt-4 text-xs text-gray-500">{tr("M-Pesa unavailable right now.")}</p>
            )}
          </Card>
        )}

        {(access.chapa.active || chapaEnd) && (
          <Card className="mt-4 p-4 sm:p-6">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
              {tr("Telebirr pass")}
            </h2>
            {access.chapa.active && chapaEnd ? (
              <p className="mt-2">{tr("Active until {0}", [formatDate(chapaEnd)])}</p>
            ) : (
              <p className="mt-2">
                {chapaEnd ? tr("Ended on {0}", [formatDate(chapaEnd)]) : tr("Ended")}
              </p>
            )}
            <p className="mt-1 text-xs text-gray-500">
              {tr("Telebirr passes don't renew automatically.")}{" "}
              {access.chapa.active
                ? tr("Buying again adds time after your current end date.")
                : tr("Renewing starts a new pass from today.")}
            </p>
            {getPaymentAvailability().chapa ? (
              <ChapaRenewButtons
                label={access.chapa.active ? tr("Extend with Telebirr") : tr("Renew with Telebirr")}
              />
            ) : (
              <p className="mt-4 text-xs text-gray-500">{tr("Telebirr unavailable right now.")}</p>
            )}
          </Card>
        )}

        <Card className="mt-4 p-4 sm:p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
            {tr("Library")}
          </h2>
          <p className="mt-3 text-sm text-gray-400">
            {tr("Watch history and saved series are coming soon. Keep watching — your progress is saved automatically while you stream.")}
          </p>
          <p className="mt-2 text-xs text-gray-500">{tr("Coming soon")}</p>
        </Card>

        <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center">
          <Link href="/" className="inline-flex min-h-11 items-center text-sm text-gray-400 hover:text-white">
            {tr("Back home")}
          </Link>
          <form action={signOut}>
            <button
              type="submit"
              className="inline-flex min-h-11 items-center text-sm text-brand-gold hover:underline"
            >
              {tr("Sign out")}
            </button>
          </form>
        </div>
      </main>
      <Footer />
    </div>
  );
}

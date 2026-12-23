import { track } from "@vercel/analytics";
import type { StripePlanKey } from "@/lib/stripe/plans";

export type PaywallTrigger =
  | "end_of_free_trial"
  | "end_of_final_episode"
  | "locked_episode_click"
  | "direct_navigation"
  | "manual_subscribe_button"
  | "persistent_cta";

export function trackEpisodeStarted(props: {
  episode_id: string;
  series_slug: string;
  episode_number: number;
  is_free: boolean;
  is_authenticated: boolean;
  is_subscribed: boolean;
}) {
  track("episode_started", props);
}

export function trackEpisodeCompleted(props: {
  episode_id: string;
  series_slug: string;
  episode_number: number;
  watch_time_seconds: number;
  total_duration_seconds: number;
  completion_percentage: number;
}) {
  track("episode_completed", props);
}

export function trackEpisodeAdvanced(props: {
  from_episode_id: string;
  to_episode_id: string;
  series_slug: string;
  method: "autoplay" | "manual_tap";
}) {
  track("episode_advanced", props);
}

export function trackPaywallViewed(props: {
  episode_id: string;
  series_slug: string;
  trigger: PaywallTrigger;
}) {
  track("paywall_viewed", props);
}

export function trackSubscriptionCheckoutStarted(props: {
  plan: StripePlanKey | "season_pass";
  price_amount: number;
  currency: string;
  episode_id: string | undefined;
  payment_hint?: string;
}) {
  track("subscription_checkout_started", props);
}

/** Kenya M-Pesa GlobalPay instructional path (Stripe checkout). */
export function trackMpesaGlobalPayOptionViewed(props: {
  episode_id: string | undefined;
  series_slug: string | undefined;
}) {
  track("mpesa_globalpay_option_viewed", props);
}

export function trackMpesaGlobalPayOptionTapped(props: {
  episode_id: string | undefined;
  series_slug: string | undefined;
}) {
  track("mpesa_globalpay_option_tapped", props);
}

export function trackMpesaGlobalPayContinueTapped(props: {
  plan: StripePlanKey;
  episode_id: string | undefined;
}) {
  track("mpesa_globalpay_continue_tapped", props);
}

/** Ethiopia telebirr virtual Mastercard path (Stripe checkout, payment_hint telebirr_mastercard). */
export function trackTelebirrMastercardOptionViewed(props: {
  episode_id: string | undefined;
  series_slug: string | undefined;
  payment_hint: string;
}) {
  track("telebirr_mastercard_option_viewed", props);
}

export function trackTelebirrMastercardOptionTapped(props: {
  episode_id: string | undefined;
  series_slug: string | undefined;
  payment_hint: string;
}) {
  track("telebirr_mastercard_option_tapped", props);
}

export function trackTelebirrMastercardContinueTapped(props: {
  plan: StripePlanKey;
  episode_id: string | undefined;
  payment_hint: string;
  language: "am" | "en";
}) {
  track("telebirr_mastercard_continue_tapped", props);
}

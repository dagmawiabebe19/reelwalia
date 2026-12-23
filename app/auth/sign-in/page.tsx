import { SignInPageClient } from "./sign-in-form";
import type { Metadata } from "next";
import { getT } from "@/lib/i18n/server";

export function generateMetadata(): Metadata {
  const tr = getT();
  return {
    title: `${tr("Sign In")} — ReelWalia`,
    description: tr("Sign in to ReelWalia to save progress and manage your subscription."),
  };
}

export default function SignInPage() {
  return <SignInPageClient />;
}

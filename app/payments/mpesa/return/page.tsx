import type { Metadata } from "next";
import { getT } from "@/lib/i18n/server";
import { Footer } from "@/components/layout/Footer";
import { TopNav } from "@/components/layout/TopNav";
import { MpesaReturnStatus } from "@/components/payments/MpesaReturnStatus";

export function generateMetadata(): Metadata {
  const tr = getT();
  return {
    title: `${tr("Confirming M-Pesa payment")} — ReelWalia`,
    robots: { index: false, follow: false },
  };
}

export default async function MpesaReturnPage(
  props: {
    searchParams: Promise<{ payment_id?: string; cancelled?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const paymentId = searchParams.payment_id?.trim() ?? "";
  const cancelled = searchParams.cancelled === "1";

  return (
    <div className="flex min-h-screen flex-col bg-black text-white">
      <TopNav />
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center px-4 py-16">
        <MpesaReturnStatus paymentId={paymentId} cancelled={cancelled} />
      </main>
      <Footer />
    </div>
  );
}

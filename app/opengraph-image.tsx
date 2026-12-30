import { ImageResponse } from "next/og";
import { BRAND_TAGLINE } from "@/lib/brand";
import { BrandLockup } from "@/lib/brand-mark-image";

export const alt = "Reel Walia — Stories That Move You";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "#000000",
          color: "#ffffff",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <BrandLockup height={210} />
        <p
          style={{
            marginTop: 32,
            fontSize: 34,
            fontWeight: 500,
            letterSpacing: "0.01em",
            color: "#A1A1AA",
          }}
        >
          {BRAND_TAGLINE}
        </p>
      </div>
    ),
    { ...size }
  );
}

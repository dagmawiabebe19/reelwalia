import {
  BRAND_GOLD,
  BRAND_INK,
  BRAND_MARK_PATH,
  BRAND_MARK_SMALL_PATH,
  BRAND_MARK_VIEWBOX,
  BRAND_WORDMARK,
} from "@/lib/brand-mark-paths";

/** App icon: dark ibex on gold. `rounded` is for browser tabs; phones round the corners themselves. */
export function BrandIcon({ size, rounded = false }: { size: number; rounded?: boolean }) {
  const small = size < 64;
  const mark = Math.round(size * (small ? 0.84 : 0.7));
  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: BRAND_GOLD,
        borderRadius: rounded ? size * 0.2 : 0,
      }}
    >
      <svg width={mark} height={mark} viewBox={BRAND_MARK_VIEWBOX} xmlns="http://www.w3.org/2000/svg">
        <path d={small ? BRAND_MARK_SMALL_PATH : BRAND_MARK_PATH} fill={BRAND_INK} />
      </svg>
    </div>
  );
}

/** Mark and name side by side, for link preview images. */
export function BrandLockup({ height }: { height: number }) {
  const word = height * 0.6;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: height * 0.2 }}>
      <svg width={height} height={height} viewBox={BRAND_MARK_VIEWBOX} xmlns="http://www.w3.org/2000/svg">
        <path d={BRAND_MARK_PATH} fill={BRAND_GOLD} />
      </svg>
      <svg
        width={(word * BRAND_WORDMARK.width) / BRAND_WORDMARK.height}
        height={word}
        viewBox={`0 0 ${BRAND_WORDMARK.width} ${BRAND_WORDMARK.height}`}
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d={BRAND_WORDMARK.reel} fill="#FFFFFF" />
        <path d={BRAND_WORDMARK.walia} fill={BRAND_GOLD} />
      </svg>
    </div>
  );
}

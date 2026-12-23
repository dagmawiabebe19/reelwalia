import Image from "next/image";

/**
 * Artwork from our own storage goes through the image optimizer (originals are
 * multi-megabyte PNGs). Anything else falls back to a plain lazy image. The
 * parent must be positioned: the image fills it.
 */
export function PosterImage({
  src,
  alt,
  sizes,
  className = "",
  priority = false,
}: {
  src: string;
  alt: string;
  /** CSS width of the image, e.g. "(min-width: 640px) 192px, 140px". */
  sizes: string;
  className?: string;
  priority?: boolean;
}) {
  if (isOptimizable(src)) {
    return <Image src={src} alt={alt} fill sizes={sizes} quality={70} priority={priority} className={className} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      className={`absolute inset-0 h-full w-full ${className}`}
    />
  );
}

/** Keep in sync with images.remotePatterns in next.config.mjs. */
export function isOptimizable(src: string): boolean {
  try {
    const url = new URL(src);
    return (
      url.protocol === "https:" &&
      url.hostname === "joqibhmmegycfadipnki.supabase.co" &&
      url.pathname.startsWith("/storage/v1/object/public/") &&
      !url.search
    );
  } catch {
    return false;
  }
}

import Image from "next/image";

/** Our own files and Supabase uploads are resized; any other host is shown as it is. */
export function ShopImage({ src, alt, sizes, priority, className }: { src: string; alt: string; sizes: string; priority?: boolean; className?: string }) {
  const local = src.startsWith("/") || src.startsWith("https://joqibhmmegycfadipnki.supabase.co/storage/v1/object/public/");
  return <Image src={src} alt={alt} fill sizes={sizes} priority={priority} unoptimized={!local} className={className} />;
}

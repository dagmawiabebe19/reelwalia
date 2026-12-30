"use client";

import { useState } from "react";
import { ShopImage } from "@/components/shop/ShopImage";
import { useT } from "#i18n";

export function Gallery({ images, name }: { images: string[]; name: string }) {
  const tr = useT();
  const [index, setIndex] = useState(0);
  return (
    <div>
      <div className="relative aspect-[4/5] overflow-hidden rounded-xl bg-zinc-900 sm:aspect-square">
        <ShopImage key={images[index]} src={images[index]} alt={name} priority sizes="(min-width: 1024px) 640px, 100vw" className="object-cover motion-safe:animate-subscribe-fade-in" />
      </div>
      {images.length > 1 && (
        <div className="mt-3 grid grid-cols-4 gap-3">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              aria-label={tr("Photo {0} of {1}", [i + 1, images.length])}
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
              className={`relative aspect-square overflow-hidden rounded-lg bg-zinc-900 ring-2 transition ${i === index ? "ring-white" : "ring-transparent hover:ring-white/40"}`}
            >
              <ShopImage src={src} alt="" sizes="160px" className="object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

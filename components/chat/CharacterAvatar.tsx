"use client";

import { useState } from "react";
import Image from "next/image";
import { isOptimizable } from "@/components/ui/PosterImage";

/** Circular character avatar with graceful fallback when URL is missing/broken. */
export function CharacterAvatar({
  name,
  avatarUrl,
  sizeClass = "h-14 w-14",
  textClass = "text-lg",
  className = "",
}: {
  name: string;
  avatarUrl: string | null | undefined;
  sizeClass?: string;
  textClass?: string;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const initial = (name?.trim().charAt(0) || "?").toUpperCase();
  const trimmedUrl = avatarUrl?.trim() || "";
  const showImage =
    !!trimmedUrl && !broken && !trimmedUrl.includes("<PLACEHOLDER");

  return (
    <div className={`relative shrink-0 ${sizeClass} ${className}`}>
      <div
        className={`flex h-full w-full items-center justify-center overflow-hidden rounded-full border-2 border-obsidian-red/40 bg-gradient-to-br from-obsidian-red/30 via-zinc-900 to-black shadow-[0_0_24px_rgba(224,60,47,0.25)]`}
      >
        {showImage && isOptimizable(trimmedUrl) ? (
          <Image
            src={trimmedUrl}
            alt={name}
            width={96}
            height={96}
            className="h-full w-full object-cover"
            onError={() => setBroken(true)}
          />
        ) : showImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={trimmedUrl}
            alt={name}
            className="h-full w-full object-cover"
            onError={() => setBroken(true)}
          />
        ) : (
          <span className={`font-display font-bold text-obsidian-red ${textClass}`}>
            {initial}
          </span>
        )}
      </div>
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveSeries, type SeriesFormData } from "@/app/admin/actions";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { PosterUpload } from "@/components/admin/PosterUpload";
import { DEFAULT_FREE_EPISODE_COUNT } from "@/lib/access";
import { DEFAULT_SERIES_ORIENTATION } from "@/lib/series-orientation";
import { slugify } from "@/lib/slug";
import { formatGlossaryLine, suggestGlossaryTitles } from "@/lib/captions/auto/titles";
import { SERIES_GENRES, type Series, type SeriesOrientation } from "@/lib/types/database";

interface SeriesFormProps {
  initial?: Partial<Series> & { id?: string };
}

export function SeriesForm({ initial }: SeriesFormProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState(initial?.title ?? "");
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [slugManual, setSlugManual] = useState(!!initial?.slug);
  const [synopsis, setSynopsis] = useState(initial?.description ?? "");
  const [genre, setGenre] = useState<(typeof SERIES_GENRES)[number]>(
    (initial?.genre?.[0] as (typeof SERIES_GENRES)[number]) ?? "Drama"
  );
  const [totalEpisodes, setTotalEpisodes] = useState(initial?.total_episodes ?? 10);
  const [freeEpisodeCount, setFreeEpisodeCount] = useState(
    initial?.free_episode_count ?? DEFAULT_FREE_EPISODE_COUNT
  );
  const [posterUrl, setPosterUrl] = useState(initial?.poster_url ?? "");
  const [heroBannerUrl, setHeroBannerUrl] = useState(initial?.banner_url ?? "");
  const [isFeatured, setIsFeatured] = useState(initial?.is_featured ?? false);
  const [isPublished, setIsPublished] = useState(initial?.status === "published");
  const [orientation, setOrientation] = useState<SeriesOrientation>(
    initial?.orientation ?? DEFAULT_SERIES_ORIENTATION
  );
  const [captionGlossary, setCaptionGlossary] = useState(
    suggestGlossaryTitles(
      {
        terms: (initial?.caption_glossary?.terms ?? []).map((item) => ({
          term: item.term,
          spellings: item.spellings,
          mishearings: item.mishearings,
          revealedInEpisode: item.revealedInEpisode,
          source: item.source,
        })),
      },
      initial?.title ?? ""
    )
      .terms.map((item) => formatGlossaryLine(item))
      .join("\n")
  );
  const [burnedInCaptions, setBurnedInCaptions] = useState(
    Boolean(initial?.has_burned_in_captions)
  );
  const [captionCast, setCaptionCast] = useState(
    (initial?.caption_glossary?.cast ?? [])
      .map((note) => {
        const facts = (note.facts ?? [])
          .filter((fact) => fact.kind !== "gender")
          .map((fact) => `${fact.text} [ep ${fact.revealedInEpisode}]`)
          .join("; ");
        const episode = note.revealedInEpisode ?? note.facts?.[0]?.revealedInEpisode ?? 1;
        return `${note.name} | ${note.gender} | ${facts || note.relationships} | ${note.source} | ep:${episode}`;
      })
      .join("\n")
  );
  const [castMessage, setCastMessage] = useState<string | null>(null);

  const handleTitleChange = (value: string) => {
    setTitle(value);
    if (!slugManual) setSlug(slugify(value));
  };

  const submit = () => {
    setError(null);
    const data: SeriesFormData = {
      id: initial?.id,
      title,
      slug,
      synopsis,
      genre,
      total_episodes: totalEpisodes,
      free_episode_count: freeEpisodeCount,
      poster_url: posterUrl,
      hero_banner_url: heroBannerUrl,
      is_featured: isFeatured,
      is_published: isPublished,
      orientation,
      caption_glossary: captionGlossary,
      caption_cast: captionCast,
      has_burned_in_captions: burnedInCaptions,
    };

    startTransition(async () => {
      try {
        await saveSeries(data);
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Save failed");
      }
    });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <AdminPageHeader
        title={initial?.id ? "Edit Series" : "Add Series"}
        backHref="/admin/series"
        backLabel="Back to catalog"
      />

      <div className="rw-form-section space-y-4">
        <label className="block space-y-1.5">
          <span className="rw-form-label">Title</span>
          <input
            value={title}
            onChange={(e) => handleTitleChange(e.target.value)}
            className="rw-form-input"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="rw-form-label">Slug</span>
          <input
            value={slug}
            onChange={(e) => {
              setSlugManual(true);
              setSlug(e.target.value);
            }}
            className="rw-form-input font-mono text-sm"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="rw-form-label">Synopsis</span>
          <textarea
            value={synopsis}
            onChange={(e) => setSynopsis(e.target.value)}
            rows={4}
            className="rw-form-textarea"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="rw-form-label">Genre</span>
          <select
            value={genre}
            onChange={(e) => setGenre(e.target.value as (typeof SERIES_GENRES)[number])}
            className="rw-form-select"
          >
            {SERIES_GENRES.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="rw-form-section">
        <h2 className="rw-form-section-title">Orientation</h2>
        <div className="mt-4 flex flex-wrap gap-4 text-sm text-zinc-300">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              name="orientation"
              value="vertical"
              checked={orientation === "vertical"}
              onChange={() => setOrientation("vertical")}
              className="accent-obsidian-red"
            />
            Vertical (9:16)
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              name="orientation"
              value="landscape"
              checked={orientation === "landscape"}
              onChange={() => setOrientation("landscape")}
              className="accent-obsidian-red"
            />
            Landscape (16:9)
          </label>
        </div>
      </div>

      <div className="rw-form-section">
        <h2 className="rw-form-section-title">Episodes & Access</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="rw-form-label">Total episodes</span>
            <input
              type="number"
              min={1}
              value={totalEpisodes}
              onChange={(e) => setTotalEpisodes(Number(e.target.value))}
              className="rw-form-input"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="rw-form-label">Free episode count</span>
            <input
              type="number"
              min={0}
              value={freeEpisodeCount}
              onChange={(e) => setFreeEpisodeCount(Number(e.target.value))}
              className="rw-form-input"
            />
          </label>
        </div>
      </div>

      <div className="rw-form-section">
        <h2 className="rw-form-section-title">Artwork</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <PosterUpload label="Poster" value={posterUrl} onChange={setPosterUrl} />
          <PosterUpload
            label="Hero banner"
            value={heroBannerUrl}
            onChange={setHeroBannerUrl}
          />
        </div>
      </div>

      <div className="rw-form-section">
        <h2 className="rw-form-section-title">Captions</h2>
        <label className="mt-4 block space-y-1.5">
          <span className="rw-form-label">Glossary</span>
          <textarea
            value={captionGlossary}
            onChange={(e) => setCaptionGlossary(e.target.value)}
            rows={4}
            placeholder={"Abebe\nYour Grace | auto | es:Su Gracia | am:እመቤቴ | sw:Mtukufu"}
            className="rw-form-textarea"
          />
        </label>
        <label className="mt-4 block space-y-1.5">
          <span className="rw-form-label">Cast notes</span>
          <textarea
            value={captionCast}
            onChange={(e) => setCaptionCast(e.target.value)}
            rows={4}
            placeholder={"Kabir | man | Aanya's ex [ep 1] | confirmed | ep:1\nAanya | woman | Kabir's ex [ep 1] | auto | ep:1"}
            className="rw-form-textarea"
          />
        </label>
        {initial?.id && (
          <button
            type="button"
            className="mt-3 rounded-md border border-white/10 px-3 py-1.5 text-xs"
            onClick={() => {
              setCastMessage(null);
              startTransition(async () => {
                const res = await fetch(`/api/admin/series/${initial.id}/cast`, { method: "POST" });
                const data = await res.json();
                if (!res.ok) {
                  setCastMessage(data.error ?? "Could not fill cast notes");
                  return;
                }
                setCaptionCast(
                  (data.cast ?? [])
                    .map(
                      (note: {
                        name: string;
                        gender: string;
                        relationships: string;
                        source: string;
                        revealedInEpisode?: number;
                        facts?: Array<{ kind: string; text: string; revealedInEpisode: number }>;
                      }) => {
                        const facts = (note.facts ?? [])
                          .filter((fact) => fact.kind !== "gender")
                          .map((fact) => `${fact.text} [ep ${fact.revealedInEpisode}]`)
                          .join("; ");
                        const episode = note.revealedInEpisode ?? note.facts?.[0]?.revealedInEpisode ?? 1;
                        return `${note.name} | ${note.gender} | ${facts || note.relationships} | ${note.source} | ep:${episode}`;
                      }
                    )
                    .join("\n")
                );
                setCastMessage("Cast notes updated. Confirmed lines were kept.");
              });
            }}
          >
            Fill cast notes
          </button>
        )}
        {castMessage && <p className="mt-2 text-xs text-zinc-400">{castMessage}</p>}
        <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm text-zinc-300">
          <input
            type="checkbox"
            checked={burnedInCaptions}
            onChange={(e) => setBurnedInCaptions(e.target.checked)}
            className="h-4 w-4 accent-obsidian-red"
          />
          Video already has burned-in captions
        </label>
      </div>

      <div className="rw-form-section">
        <h2 className="rw-form-section-title">Visibility</h2>
        <div className="mt-4 flex flex-wrap gap-6 text-sm text-zinc-300">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={isFeatured}
              onChange={(e) => setIsFeatured(e.target.checked)}
              className="h-4 w-4 accent-obsidian-red"
            />
            Featured
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={isPublished}
              onChange={(e) => setIsPublished(e.target.checked)}
              className="h-4 w-4 accent-obsidian-red"
            />
            Published
          </label>
        </div>
        <p className="mt-2 text-xs text-zinc-500">
          Homepage Featured order is managed under{" "}
          <a href="/admin/featured" className="text-obsidian-red hover:underline">
            Featured order
          </a>
          .
        </p>
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      <button
        type="button"
        disabled={pending || !title.trim()}
        onClick={submit}
        className="rw-btn-primary min-h-11 px-6"
      >
        {pending ? "Saving…" : "Save Series"}
      </button>
    </div>
  );
}

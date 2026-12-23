"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { CharacterAvatar } from "@/components/chat/CharacterAvatar";
import { usePlayer, type NavMethod } from "@/components/player/PlayerContext";
import { CloseIcon, HeartIcon, LockIcon, PauseIcon, PlayIcon } from "@/components/player/icons";
import { orderedCaptionLanguages } from "@/lib/captions/player-choice";
import { SHORTCUTS } from "@/lib/player/keyboard";
import { watchedFraction } from "@/lib/player/resume";
import { PLAYBACK_SPEEDS } from "@/lib/player/settings";
import { readEpisodePositions } from "@/lib/player/resume";
import { groupBySeason, isStandaloneFilm } from "@/lib/seasons";
import { SeasonHeading } from "@/components/watch/SeasonLabel";
import { useT } from "#i18n";

/** Numbered episode grid: locks, current highlighted, watched progress. */
export function EpisodeGrid({
  method,
  onPicked,
  columns = 5,
}: {
  method: NavMethod;
  onPicked?: () => void;
  columns?: number;
}) {
  const tr = useT();
  const { data, episodes, current, goTo, openPaywall } = usePlayer();
  const [positions, setPositions] = useState<Record<string, { seconds: number; duration: number }>>({});
  useEffect(() => setPositions(readEpisodePositions()), [current.id]);

  return (
    <div className="space-y-5" data-episode-grid>
      {groupBySeason(episodes.map((ep, i) => ({ ep, i })), ({ ep }) => ep.number, data.series.slug).map((season) => (
        <section key={season.number} className="space-y-2">
          {!isStandaloneFilm(data.series.orientation, episodes.length) && <SeasonHeading season={season} />}
          <ol className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {season.episodes.map(({ ep, i }) => {
              const isCurrent = ep.id === current.id;
              const local = positions[ep.id];
              const fraction = watchedFraction(
                Math.max(local?.seconds ?? 0, ep.progressSeconds),
                ep.durationSeconds ?? local?.duration ?? null,
                ep.completed
              );
              return (
                <li key={ep.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (isCurrent) {
                        if (ep.locked) openPaywall({ episodeId: ep.id, trigger: "locked_episode_click" });
                        onPicked?.();
                        return;
                      }
                      goTo(i, method);
                      onPicked?.();
                    }}
                    aria-current={isCurrent ? "true" : undefined}
                    aria-label={ep.locked ? tr("Episode {0} (locked)", [ep.number]) : tr("Episode {0}", [ep.number])}
                    className={`relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg text-sm font-semibold tabular-nums transition active:scale-95 ${
                      isCurrent
                        ? "bg-obsidian-red text-white ring-2 ring-obsidian-red/60"
                        : ep.locked
                          ? "bg-white/[0.06] text-white/45"
                          : "bg-white/[0.1] text-white hover:bg-white/[0.16]"
                    }`}
                  >
                    {ep.number}
                    {ep.locked && <LockIcon className="absolute right-1 top-1 h-3 w-3 opacity-70" />}
                    {!ep.locked && fraction > 0 && !isCurrent && (
                      <span className="absolute inset-x-1 bottom-1 h-[3px] overflow-hidden rounded-full bg-white/15">
                        <span className="block h-full bg-obsidian-red" style={{ width: `${fraction * 100}%` }} />
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

export function CaptionMenu({ onDone }: { onDone?: () => void }) {
  const tr = useT();
  const { current, captionTracksFor, captionLangFor, setCaptionLang } = usePlayer();
  const tracks = captionTracksFor(current.id);
  const langs = orderedCaptionLanguages(tracks.map((t) => t.languageCode));
  const selected = captionLangFor(current.id);
  const options: Array<{ code: string | null; label: string }> = [
    { code: null, label: tr("Off") },
    ...langs.map((code) => ({ code, label: tracks.find((t) => t.languageCode === code)?.languageLabel ?? code })),
  ];
  return (
    <div role="menu" aria-label={tr("Captions")} className="min-w-[10rem] py-1" data-caption-menu>
      {langs.length === 0 && <p className="px-4 py-2 text-xs text-white/60">{tr("No captions for this episode")}</p>}
      {options.map((option) => (
        <button
          key={option.code ?? "off"}
          type="button"
          role="menuitemradio"
          aria-checked={selected === option.code}
          lang={option.code ?? undefined}
          onClick={() => {
            setCaptionLang(option.code);
            onDone?.();
          }}
          className={`flex w-full items-center justify-between gap-6 px-4 py-2.5 text-left text-sm ${
            selected === option.code ? "font-semibold text-obsidian-red" : "text-white"
          }`}
          style={{ fontFamily: option.code ? "var(--font-caption), var(--font-sans), sans-serif" : undefined }}
        >
          {option.label}
          {selected === option.code && <span aria-hidden>✓</span>}
        </button>
      ))}
    </div>
  );
}

export function SpeedMenu({ onDone }: { onDone?: () => void }) {
  const tr = useT();
  const { speed, setSpeed } = usePlayer();
  return (
    <div role="menu" aria-label={tr("Playback speed")} className="min-w-[8rem] py-1">
      {PLAYBACK_SPEEDS.map((value) => (
        <button
          key={value}
          type="button"
          role="menuitemradio"
          aria-checked={speed === value}
          onClick={() => {
            setSpeed(value);
            onDone?.();
          }}
          className={`flex w-full items-center justify-between gap-6 px-4 py-2.5 text-left text-sm ${
            speed === value ? "font-semibold text-obsidian-red" : "text-white"
          }`}
        >
          {value === 1 ? tr("Normal") : `${value}x`}
          {speed === value && <span aria-hidden>✓</span>}
        </button>
      ))}
    </div>
  );
}

export function CountdownPill({ className }: { className?: string }) {
  const tr = useT();
  const { countdown, cancelCountdown, episodes, index, goTo } = usePlayer();
  const next = episodes[index + 1];
  if (countdown == null || !next) return null;
  return (
    <div
      className={`pointer-events-auto flex items-center gap-2 rounded-full border border-white/15 bg-black/70 py-1.5 pl-3 pr-1.5 text-xs text-white backdrop-blur-md ${className ?? ""}`}
      data-next-countdown
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button type="button" className="font-semibold" onClick={() => goTo(index + 1, "button")}>{tr("Next episode in {0}s", [countdown])}</button>
      <button
        type="button"
        onClick={cancelCountdown}
        className="rounded-full bg-white/15 px-2 py-1 text-[11px] font-semibold"
        aria-label={tr("Cancel autoplay")}
      >
        {tr("Cancel")}
      </button>
    </div>
  );
}

export function LockedOverlay({
  episodeId,
  episodeNumber,
  posterUrl,
  compact = false,
}: {
  episodeId: string;
  episodeNumber: number;
  posterUrl: string | null;
  compact?: boolean;
}) {
  const tr = useT();
  const { data, openPaywall, awaitingAccess } = usePlayer();
  return (
    <div className="absolute inset-0 z-[5] flex flex-col items-center justify-center overflow-hidden bg-black p-6 text-center" data-locked-slide>
      {posterUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={posterUrl} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover blur-xl brightness-50" />
      )}
      <div className="absolute inset-0 bg-black/35" />
      <div className="relative flex flex-col items-center">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full border border-white/20 bg-black/60">
          <LockIcon className="h-7 w-7 text-obsidian-red" />
        </div>
        <p className="text-xs uppercase tracking-widest text-gray-300">{data.series.title}</p>
        <p className="mt-1 font-display text-lg uppercase text-white">{tr("Episode {0}", [episodeNumber])}</p>
        {awaitingAccess ? (
          <p className="mt-4 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-gray-200">{tr("Activating your subscription…")}</p>
        ) : (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => openPaywall({ episodeId, trigger: "locked_episode_click" })}
            className={`rw-btn-primary mt-4 ${compact ? "text-xs" : ""}`}
          >
            {tr("Unlock episode")}
          </button>
        )}
      </div>
    </div>
  );
}

export function TapForSound({ className }: { className?: string }) {
  const tr = useT();
  const { ctrl, enableSound, activeVideo } = usePlayer();
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!activeVideo) return;
    const sync = () => setPlaying(!activeVideo.paused);
    sync();
    activeVideo.addEventListener("play", sync);
    activeVideo.addEventListener("pause", sync);
    return () => {
      activeVideo.removeEventListener("play", sync);
      activeVideo.removeEventListener("pause", sync);
    };
  }, [activeVideo]);
  if (!ctrl.needsTapForSound || !playing) return null;
  return (
    <button
      type="button"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        enableSound();
      }}
      className={`pointer-events-auto rounded-full border border-white/15 bg-black/60 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-md ${className ?? ""}`}
      data-tap-for-sound
    >
      {tr("🔇 Tap for sound")}
    </button>
  );
}

export function CenterFlash({ kind, nonce }: { kind: "play" | "pause" | null; nonce: number }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!kind) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 550);
    return () => clearTimeout(t);
  }, [kind, nonce]);
  if (!kind) return null;
  return (
    <div
      className={`pointer-events-none absolute left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2 transition-opacity duration-300 ${
        visible ? "opacity-100" : "opacity-0"
      }`}
      aria-hidden
    >
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/55">
        {kind === "play" ? <PlayIcon className="ml-1 h-8 w-8 text-white" /> : <PauseIcon className="h-8 w-8 text-white" />}
      </span>
    </div>
  );
}

export function HeartBurst({ bursts }: { bursts: Array<{ id: number; x: number; y: number }> }) {
  const { reducedMotion } = usePlayer();
  return (
    <>
      {bursts.map((b) => (
        <span
          key={b.id}
          className={`pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2 text-obsidian-red ${
            reducedMotion ? "" : "animate-[rw-heart_700ms_ease-out_forwards]"
          }`}
          style={{ left: b.x, top: b.y }}
          aria-hidden
        >
          <HeartIcon className="h-24 w-24 drop-shadow-[0_4px_16px_rgba(0,0,0,0.5)]" />
        </span>
      ))}
    </>
  );
}

export function SkipFlash({ side, nonce }: { side: "left" | "right" | null; nonce: number }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!side) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 500);
    return () => clearTimeout(t);
  }, [side, nonce]);
  if (!side || !visible) return null;
  return (
    <div
      className={`pointer-events-none absolute top-1/2 z-30 -translate-y-1/2 rounded-full bg-black/50 px-4 py-2 text-sm font-semibold text-white ${
        side === "left" ? "left-[12%]" : "right-[12%]"
      }`}
    >
      {side === "left" ? "« 10s" : "10s »"}
    </div>
  );
}

/** Bottom sheet (portrait) or side sheet (landscape). */
export function Sheet({
  open,
  onClose,
  title,
  side = "bottom",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  side?: "bottom" | "right";
  children: ReactNode;
}) {
  const tr = useT();
  const { reducedMotion } = usePlayer();
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(raf);
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), reducedMotion ? 0 : 260);
    return () => clearTimeout(t);
  }, [open, reducedMotion]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);
  if (!mounted) return null;
  const panel =
    side === "bottom"
      ? `inset-x-0 bottom-0 max-h-[72%] rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))] ${shown ? "translate-y-0" : "translate-y-full"}`
      : `inset-y-0 right-0 w-[min(22rem,60%)] pr-[env(safe-area-inset-right)] ${shown ? "translate-x-0" : "translate-x-full"}`;
  return (
    <div
      className="fixed inset-0 z-[60]"
      onPointerDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-sheet={title}
    >
      <button
        type="button"
        aria-label={tr("Close")}
        className={`absolute inset-0 bg-black/50 transition-opacity duration-200 ${shown ? "opacity-100" : "opacity-0"}`}
        onClick={onClose}
      />
      <div
        className={`absolute flex flex-col overflow-hidden border-white/10 bg-zinc-950/95 text-white backdrop-blur-xl transition-transform duration-[260ms] ease-out motion-reduce:transition-none ${panel}`}
      >
        <div className="flex items-center justify-between px-4 pb-2 pt-3">
          <h2 className="font-display text-sm uppercase tracking-wide">{title}</h2>
          <button type="button" onClick={onClose} aria-label={tr("Close")} className="rounded-full p-2 text-white/70 hover:text-white">
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3">{children}</div>
      </div>
    </div>
  );
}

export function ShortcutHelp() {
  const tr = useT();
  const { shortcutsOpen, setShortcutsOpen } = usePlayer();
  if (!shortcutsOpen) return null;
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={tr("Keyboard shortcuts")}
      data-player-dialog
      onClick={() => setShortcutsOpen(false)}
    >
      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-zinc-950 p-5 text-white" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-base uppercase tracking-wide">{tr("Keyboard shortcuts")}</h2>
          <button type="button" onClick={() => setShortcutsOpen(false)} aria-label={tr("Close")} className="text-white/70 hover:text-white">
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
        <dl className="space-y-2 text-sm">
          {SHORTCUTS.map((s) => (
            <div key={s.keys} className="flex items-center justify-between gap-4">
              <dt className="text-white/75">{tr.maybe(s.label)}</dt>
              <dd>
                <kbd className="rounded-md border border-white/15 bg-white/10 px-2 py-0.5 font-mono text-xs">{s.keys}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

export function ChatList() {
  const tr = useT();
  const { data, current } = usePlayer();
  return (
    <ul className="space-y-2">
      {data.characters.map((character) => {
        const target = `/chat/${character.id}?episode=${current.number}&from=${encodeURIComponent(data.series.slug)}`;
        const href = data.isAuthenticated ? target : `/auth/sign-in?next=${encodeURIComponent(target)}`;
        return (
          <li key={character.id}>
            <Link href={href} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3 active:scale-[0.99]">
              <CharacterAvatar name={character.name} avatarUrl={character.avatar_url} sizeClass="h-12 w-12" textClass="text-lg" />
              <div className="min-w-0 flex-1">
                <p className="font-display text-sm uppercase tracking-wide text-white">{character.name}</p>
                {character.short_bio && <p className="mt-0.5 line-clamp-2 text-xs text-zinc-400">{tr.maybe(character.short_bio)}</p>}
              </div>
              <span className="rw-btn-primary min-h-9 px-3 text-[11px]">{tr("Chat")}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

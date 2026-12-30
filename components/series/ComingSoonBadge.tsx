import { useT } from "#i18n";
interface ComingSoonBadgeProps {
  className?: string;
  size?: "sm" | "md";
}

export function ComingSoonBadge({
  className = "",
  size = "sm",
}: ComingSoonBadgeProps) {
  const tr = useT();
  const sizeClass =
    size === "md"
      ? "px-3 py-1.5 text-sm"
      : "px-2 py-1 text-xs";

  return (
    <span
      className={`font-display uppercase tracking-wide text-brand-ink ${sizeClass} rounded-md bg-brand-gold ${className}`}
    >
      {tr("Coming Soon")}
    </span>
  );
}

export function isMissingCaptionSchema(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const message = `${error.message ?? ""} ${error.code ?? ""}`.toLowerCase();
  return (
    message.includes("caption_jobs") ||
    message.includes("caption_tracks") ||
    message.includes("caption_bulk_runs") ||
    message.includes("caption_glossary") ||
    message.includes("has_burned_in_captions") ||
    message.includes("schema cache") ||
    message.includes("does not exist") ||
    message.includes("could not find the table") ||
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "42703"
  );
}

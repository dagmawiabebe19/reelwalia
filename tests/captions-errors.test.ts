import { describe, expect, it } from "vitest";
import {
  bulkRunShouldPause,
  extractFalErrorDetails,
  isPermanentCaptionError,
  plainEnglishCaptionError,
  serializeFalCaptionError,
} from "@/lib/captions/auto/errors";

const fal422 = {
  detail: [
    {
      loc: ["body", "audio_url"],
      msg: "Failed to download the file. Please check if the URL is accessible and try again.",
      type: "file_download_error",
      url: "https://cdn.example/video/original?token=secret",
      input: "https://cdn.example/video/original?token=secret",
    },
  ],
};

describe("caption fal errors", () => {
  it("saves sanitized 422 detail with loc, msg, and type", () => {
    const stored = serializeFalCaptionError({
      error: "Unexpected status code: 422",
      payload: fal422,
    });
    expect(stored).toContain("file_download_error");
    expect(stored).toContain("body");
    expect(stored).toContain("Failed to download the file");
    expect(stored).not.toContain("https://");
    expect(stored).not.toContain("token=secret");
    expect(extractFalErrorDetails(fal422)).toEqual([
      {
        loc: ["body", "audio_url"],
        msg: "Failed to download the file. Please check if the URL is accessible and try again.",
        type: "file_download_error",
      },
    ]);
    expect(plainEnglishCaptionError(stored)).toBe("Bunny did not allow the file to be downloaded");
    expect(
      plainEnglishCaptionError(
        JSON.stringify({
          summary: stored,
          detail: [],
        })
      )
    ).toBe("Bunny did not allow the file to be downloaded");
  });

  it("does not retry permanent 422 failures", () => {
    const stored = serializeFalCaptionError({
      error: "Unexpected status code: 422",
      payload: fal422,
    });
    expect(isPermanentCaptionError(stored)).toBe(true);
    expect(isPermanentCaptionError("fal status failed (503)")).toBe(false);
    expect(isPermanentCaptionError("The caption service was temporarily unavailable")).toBe(false);
  });

  it("pauses a bulk run when the first 3 jobs share the same error", () => {
    const same = serializeFalCaptionError({
      error: "Unexpected status code: 422",
      payload: fal422,
    });
    expect(bulkRunShouldPause([same, same])).toBe(false);
    expect(bulkRunShouldPause([same, same, same])).toBe(true);
    expect(
      bulkRunShouldPause([
        same,
        same,
        serializeFalCaptionError({ error: "fal status failed (503)", payload: null }),
      ])
    ).toBe(false);
  });
});

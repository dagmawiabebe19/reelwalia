import { describe, expect, it } from "vitest";
import { decideNewPlayer, needsAdminCheck, newPlayerEnvEnabled, parsePlayerParam } from "@/lib/player/flag";

describe("NEW_PLAYER_ENABLED", () => {
  it("is on when unset, empty or true; only false rolls back", () => {
    expect(newPlayerEnvEnabled({})).toBe(true);
    expect(newPlayerEnvEnabled({ NEW_PLAYER_ENABLED: "" })).toBe(true);
    expect(newPlayerEnvEnabled({ NEW_PLAYER_ENABLED: "true" })).toBe(true);
    expect(newPlayerEnvEnabled({ NEW_PLAYER_ENABLED: " TRUE " })).toBe(true);
    expect(newPlayerEnvEnabled({ NEW_PLAYER_ENABLED: "false" })).toBe(false);
    expect(newPlayerEnvEnabled({ NEW_PLAYER_ENABLED: " False " })).toBe(false);
  });
});

describe("decideNewPlayer", () => {
  const base = { param: null, previewCookie: false, isAdmin: false } as const;

  it("shows the new player to everyone while enabled, unless ?player=old", () => {
    expect(decideNewPlayer({ ...base, envEnabled: true })).toBe(true);
    expect(decideNewPlayer({ ...base, envEnabled: true, param: "old" })).toBe(false);
    expect(decideNewPlayer({ ...base, envEnabled: true, param: "old", isAdmin: true })).toBe(false);
  });

  it("while rolled back, ?player=new and the cookie only work for the admin", () => {
    expect(decideNewPlayer({ ...base, envEnabled: false })).toBe(false);
    expect(decideNewPlayer({ ...base, envEnabled: false, param: "new" })).toBe(false);
    expect(decideNewPlayer({ ...base, envEnabled: false, previewCookie: true })).toBe(false);
    expect(decideNewPlayer({ ...base, envEnabled: false, param: "new", isAdmin: true })).toBe(true);
    expect(decideNewPlayer({ ...base, envEnabled: false, previewCookie: true, isAdmin: true })).toBe(true);
  });

  it("only looks up the user when a preview is actually requested", () => {
    expect(needsAdminCheck({ envEnabled: true, param: "new", previewCookie: true })).toBe(false);
    expect(needsAdminCheck({ envEnabled: false, param: null, previewCookie: false })).toBe(false);
    expect(needsAdminCheck({ envEnabled: false, param: "old", previewCookie: true })).toBe(false);
    expect(needsAdminCheck({ envEnabled: false, param: "new", previewCookie: false })).toBe(true);
    expect(needsAdminCheck({ envEnabled: false, param: null, previewCookie: true })).toBe(true);
    expect(parsePlayerParam(["new", "old"])).toBe("new");
    expect(parsePlayerParam("nope")).toBeNull();
  });
});

/** Series whose footage is generated with AI tools. Add new AI titles here before publishing. */
const AI_MADE_SLUGS = new Set([
  "the-age-of-princes",
  "wedded-to-the-enemy",
  "flying-with-my-boss",
  "love-at-match-point",
  "crown-of-ashes",
  "couple-up-or-be-reset",
  "the-algorithm-matched-me-with-my-ex",
]);

export function isAiMade(slug: string): boolean {
  return AI_MADE_SLUGS.has(slug);
}

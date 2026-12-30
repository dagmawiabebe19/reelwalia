/** Playable games, in display order. Game and show names stay in English, like the games themselves. */
export const GAMES = [
  { slug: "the-lions-den", art: "hub_lion_card", show: "Wedded To The Enemy", name: "The Lion’s Den" },
  { slug: "ride-with-kassa", art: "hub_grain", show: "The Age of Princes", name: "Ride with Kassa" },
  { slug: "hold-on", art: "hub_red", show: "Redbird", name: "Hold On" },
  { slug: "unite-the-provinces", art: "hub_prince", show: "The Age of Princes", name: "Unite the Provinces" },
  { slug: "ride-tatek", art: "hub_race", show: "The Age of Princes", name: "Ride, Tatek" },
  { slug: "match-point", art: "hub_tennis", show: "Love at Match Point", name: "Match Point" },
] as const;

export type GameSlug = (typeof GAMES)[number]["slug"];

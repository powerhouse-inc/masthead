import { ourPiece } from "../piece.js";
import type { IntegrationModule, TextLimit } from "../types.js";
import {
  DESCRIPTION_LENGTH,
  IMAGE,
  LINK_LENGTH,
  MAX_LENGTH,
  TITLE_LENGTH,
  VIDEO,
} from "./limits.js";

/** A title and summary stand only on the card of a teaser's link. */
const onCard = (max: number): TextLimit => ({
  max,
  count: (text) => text.trim().length,
  beyond: "shortened",
  applies: (role, media) => role === "TEASER" && media !== "VIDEO",
});

export const linkedin: IntegrationModule = {
  id: "linkedin",
  name: "LinkedIn",
  category: "social",
  summary: "Post to your own LinkedIn profile.",
  content: {
    shape: "short",
    roles: ["TEASER", "POST"],
    maxLength: MAX_LENGTH,
    // LinkedIn doesn't say how it counts. No other way gives a higher number.
    count: (text) => text.replaceAll("{link}", "·".repeat(LINK_LENGTH)).length,
    links: "clickable",
    returnsLink: "always",
    canonical: false,
    title: onCard(TITLE_LENGTH),
    excerpt: onCard(DESCRIPTION_LENGTH),
    image: { use: "optional", ...IMAGE },
    video: { use: "optional", ...VIDEO },
  },
  delivery: ourPiece("linkedin"),
  signIn: true,
  notes: [
    "Free. You need a LinkedIn app of your own, which takes a few minutes, and every app belongs to a LinkedIn page. If you have none, make one first.",
    "A sign-in lasts 60 days. After that, open the connection and sign in again.",
    "Masthead posts to your own profile. Posting to a company page needs LinkedIn’s approval and isn’t possible here.",
    "Posts have up to 3,000 characters. LinkedIn doesn’t publish how it counts them, so Masthead counts with care.",
    "After a video, you may be asked to look whether the post appeared: LinkedIn doesn’t always tell Masthead what becomes of it.",
    "A teaser shows the main post as a card with its title, summary and image.",
  ],
  setupUrl: "https://www.linkedin.com/developers/apps",
};

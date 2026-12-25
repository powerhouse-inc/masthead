import { countCodePoints, countGraphemes } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { IMAGE, MAX_ALT, MAX_EXCERPT, MAX_TITLE } from "./limits.js";

export const ghost: IntegrationModule = {
  id: "ghost",
  name: "Ghost",
  category: "publishing",
  summary: "Publish the full post on your Ghost site.",
  content: {
    shape: "article",
    roles: ["MAIN", "COPY"],
    count: countGraphemes,
    links: "clickable",
    returnsLink: "always",
    canonical: true,
    title: { max: MAX_TITLE, count: countCodePoints, beyond: "refused" },
    excerpt: { max: MAX_EXCERPT, count: countCodePoints, beyond: "refused" },
    image: {
      use: "optional",
      ...IMAGE,
      maxAlt: MAX_ALT,
      countAlt: countCodePoints,
    },
    video: { use: "none" },
  },
  delivery: ourPiece("ghost"),
  notes: [
    "You need an Admin API key from a custom integration. On Ghost(Pro), integrations need the Publisher plan or higher.",
    "No email is sent: the post goes on the site only.",
    "The post is public, so everybody can read it, whatever your site's default is.",
    `A title has up to ${MAX_TITLE} characters, a summary up to ${MAX_EXCERPT} and an image's alt text up to ${MAX_ALT}.`,
    "The text arrives as one HTML card, so it looks as approved.",
  ],
  setupUrl: "https://docs.ghost.org/admin-api",
};

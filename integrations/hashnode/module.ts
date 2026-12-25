import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { bytesOf, IMAGE, MAX_TAGS, MAX_TEXT_BYTES } from "./limits.js";
import { lostTags } from "./tags.js";

/** As long as a link may well be. */
const LINK = "x".repeat(200);

export const hashnode: IntegrationModule = {
  id: "hashnode",
  name: "Hashnode",
  category: "publishing",
  summary: "Publish the full post on your Hashnode blog.",
  content: {
    shape: "article",
    roles: ["MAIN", "COPY"],
    maxLength: MAX_TEXT_BYTES,
    // Hashnode counts bytes: a letter such as ü takes two. A `<` is sent as
    // `&lt;`, so that it isn't read as HTML.
    count: (text) =>
      bytesOf(text.replaceAll("{link}", LINK).replaceAll("<", "&lt;")),
    counts: "markdown",
    tags: { max: MAX_TAGS, lost: lostTags },
    links: "clickable",
    returnsLink: "always",
    canonical: true,
    image: { use: "optional", ...IMAGE },
    video: { use: "none" },
  },
  delivery: ourPiece("hashnode"),
  notes: [
    "Paid: since May 2026, posting from outside needs a Pro plan on your blog.",
    "You need a personal access token, which you make in your account settings under Developer.",
    `A post has up to about 90,000 characters and ${MAX_TAGS} tags.`,
    "The cover's alt text isn't sent: Hashnode has no field for it.",
    "Masthead can't ask Hashnode what an earlier try did. If one ended without a clear answer, look at your blog before you send it again.",
  ],
  setupUrl: "https://hashnode.com/settings/developer",
};

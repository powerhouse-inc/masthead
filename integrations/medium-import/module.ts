import { countGraphemes } from "../../lib/text.js";
import type { IntegrationModule } from "../types.js";

/**
 * Medium's import tool, for everybody without an integration token. Read on
 * 2026-12-25 through a search, as the page refuses automated readers:
 * https://help.medium.com/hc/en-us/articles/214550207 (it dates the story as
 * the original and names the original as canonical).
 */
export const mediumImport: IntegrationModule = {
  id: "medium-import",
  name: "Medium (import)",
  category: "publishing",
  summary:
    "Import the published post into Medium, then bring back the story's link.",
  content: {
    shape: "article",
    // Medium copies a page, so the post must be online somewhere first.
    roles: ["COPY"],
    count: countGraphemes,
    links: "clickable",
    returnsLink: "sometimes",
    canonical: true,
    image: {
      use: "optional",
      types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      maxBytes: 8 * 1024 * 1024,
    },
    video: { use: "none" },
  },
  delivery: {
    kind: "handoff",
    openUrl: "https://medium.com/p/import",
    steps: [
      "Open Medium's import page and sign in.",
      "Paste the address of the published post and press Import.",
      "Compare the story with the post: text, images and tags. Then publish it on Medium.",
      "Copy the story's link and paste it here.",
    ],
  },
  notes: [
    "Free. A person imports the post on Medium and brings back the link.",
    "Medium copies the page at the main post's address and names that page as the original.",
  ],
};

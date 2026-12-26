import { countGraphemes } from "../../lib/text.js";
import type { IntegrationModule } from "../types.js";

export const substack: IntegrationModule = {
  id: "substack",
  name: "Substack",
  category: "publishing",
  summary:
    "Get the post ready to paste into Substack, then bring back its link.",
  content: {
    shape: "article",
    roles: ["MAIN", "COPY"],
    count: countGraphemes,
    links: "clickable",
    returnsLink: "sometimes",
    canonical: false,
    image: {
      use: "optional",
      types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      maxBytes: 8 * 1024 * 1024,
    },
    video: { use: "none" },
  },
  delivery: {
    kind: "handoff",
    openUrl: "https://substack.com/",
    steps: [
      "Open Substack and start a new post.",
      "Paste the title, the summary as the subtitle, and the text, and add the image with its description.",
      "Publish the post on Substack.",
      "Copy the post’s link and paste it here.",
    ],
  },
  notes: [
    "Substack has no official way to post from outside, so a person has to paste the text and bring back the link.",
  ],
};

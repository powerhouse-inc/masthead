import { countCodePoints, countGraphemes } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { IMAGE, TAG_LENGTH, TITLE_LENGTH, USED_TAGS } from "./limits.js";
import { lostTags } from "./tags.js";

export const medium: IntegrationModule = {
  id: "medium",
  name: "Medium",
  category: "publishing",
  summary: "Publish the full post on Medium, with an integration token.",
  content: {
    shape: "article",
    roles: ["MAIN", "COPY"],
    count: countGraphemes,
    links: "clickable",
    returnsLink: "always",
    canonical: true,
    title: { max: TITLE_LENGTH, count: countCodePoints, beyond: "replaced" },
    tags: { max: USED_TAGS, maxLength: TAG_LENGTH, lost: lostTags },
    image: { use: "optional", ...IMAGE },
    video: { use: "none" },
  },
  delivery: ourPiece("medium"),
  notes: [
    "Only for people who already have an integration token: Medium gives out no new ones. Without one, use “Medium (import)”.",
    "Medium no longer supports this way of posting, and may stop it at any time.",
    `Medium uses the first ${USED_TAGS} tags, and none over ${TAG_LENGTH} characters. A title over ${TITLE_LENGTH} characters is replaced by Medium’s own in lists.`,
    "Images can be JPEG, PNG or GIF, not WebP.",
    "Tables may not survive: look at a story that has one.",
    "Masthead can’t ask Medium what an earlier try did. If one ended without a clear answer, look at your stories on Medium before you send it again.",
  ],
  setupUrl: "https://medium.com/me/settings",
};

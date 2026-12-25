import { countGraphemes } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { IMAGE } from "./limits.js";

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
    image: { use: "optional", ...IMAGE },
    video: { use: "none" },
  },
  delivery: ourPiece("medium"),
  notes: [
    "Only for people who already have an integration token: Medium gives out no new ones. Without one, use “Medium (import)”.",
    "Medium no longer supports this way of posting, and may stop it at any time.",
    "Medium uses the first three tags, and none over 25 characters. A title over 100 characters is replaced by Medium's own in lists.",
    "Images can be JPEG, PNG or GIF, not WebP.",
    "Tables may not survive: look at a story that has one.",
    "Masthead can't ask Medium what an earlier try did. If one ended without a clear answer, look at your stories on Medium before you send it again.",
  ],
  setupUrl: "https://medium.com/me/settings",
};

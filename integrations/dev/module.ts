import { countGraphemes } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { IMAGE, MAX_TAGS } from "./limits.js";

export const dev: IntegrationModule = {
  id: "dev",
  name: "DEV",
  category: "publishing",
  summary: "Publish the full post on DEV (dev.to).",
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
  delivery: ourPiece("dev"),
  notes: [
    "Free. You need an API key, which you make on dev.to under Settings, Extensions.",
    `DEV takes ${MAX_TAGS} tags of letters and digits: the first ${MAX_TAGS} are sent, without spaces and signs. A title has up to 128 characters.`,
    "DEV loads the cover from your Switchboard, so it needs a public https address, and it must stay there. The cover's alt text isn't sent: DEV has no field for it.",
    "DEV gets the article as a draft first. Masthead checks what DEV shows of it, and only then publishes it. A refused article stays as a draft in your dashboard, and the next try uses that draft again.",
    "DEV takes some signs out of a title, such as → or ½; such an article is refused. Tabs in code become spaces on DEV.",
    "The same title can't be published twice within five minutes.",
  ],
  setupUrl: "https://dev.to/settings/extensions",
};

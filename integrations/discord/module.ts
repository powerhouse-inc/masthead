import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { ALT_LENGTH, IMAGE, LINK_LENGTH, MAX_LENGTH, VIDEO } from "./limits.js";
import { escaped } from "./markdown.js";

export const discord: IntegrationModule = {
  id: "discord",
  name: "Discord",
  category: "community",
  summary: "Post to a channel of your Discord server.",
  content: {
    shape: "short",
    roles: ["TEASER", "POST"],
    maxLength: MAX_LENGTH,
    count: (text) =>
      escaped(text).replaceAll("{link}", "·".repeat(LINK_LENGTH)).length,
    links: "clickable",
    returnsLink: "always",
    canonical: false,
    image: { use: "optional", ...IMAGE, maxAlt: ALT_LENGTH },
    video: { use: "optional", ...VIDEO, maxAlt: ALT_LENGTH },
  },
  delivery: ourPiece("discord"),
  notes: [
    "Free. You need a webhook of the channel, which anyone who may manage webhooks there can make.",
    "Messages have up to 2,000 characters. Nobody is notified by @everyone or @here unless you allow it.",
    "Forum channels aren't supported, unless the address names a thread.",
  ],
  setupUrl: "https://support.discord.com/hc/en-us/articles/228383668",
};

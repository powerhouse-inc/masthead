import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { ALT_LENGTH, IMAGE, LINK_LENGTH, MAX_LENGTH, VIDEO } from "./limits.js";
import { escaped } from "./text.js";

export const slack: IntegrationModule = {
  id: "slack",
  name: "Slack",
  category: "community",
  summary: "Post to a channel of your Slack workspace.",
  content: {
    shape: "short",
    roles: ["TEASER", "POST"],
    maxLength: MAX_LENGTH,
    count: (text) =>
      escaped(text.replaceAll("{link}", "·".repeat(LINK_LENGTH))).length,
    links: "clickable",
    returnsLink: "sometimes",
    canonical: false,
    image: { use: "optional", ...IMAGE, maxAlt: ALT_LENGTH },
    video: { use: "optional", ...VIDEO, maxAlt: ALT_LENGTH },
  },
  delivery: ourPiece("slack"),
  notes: [
    "Free. You need a Slack app of your own with a bot token, which a workspace may want an admin to approve.",
    "Messages have up to 4,000 characters. Nobody is notified by @channel or @here unless you allow it.",
    "With an image or video, Slack often doesn’t say where the message is yet. Then a person is asked for the link.",
  ],
  setupUrl: "https://docs.slack.dev/app-management/quickstart-app-settings",
};

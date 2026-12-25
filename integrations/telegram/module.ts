import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import {
  CAPTION_LENGTH,
  IMAGE,
  IMAGE_RATIO,
  lengthOf,
  LINK_LENGTH,
  MAX_LENGTH,
  VIDEO,
} from "./limits.js";

export const telegram: IntegrationModule = {
  id: "telegram",
  name: "Telegram",
  category: "community",
  summary: "Post to a Telegram channel or group with a bot of your own.",
  content: {
    shape: "short",
    roles: ["TEASER", "POST"],
    maxLength: MAX_LENGTH,
    maxLengthWithMedia: CAPTION_LENGTH,
    count: (text) =>
      lengthOf(text.replaceAll("{link}", "·".repeat(LINK_LENGTH))),
    links: "clickable",
    returnsLink: "sometimes",
    canonical: false,
    image: { use: "optional", ...IMAGE, aspectRatio: IMAGE_RATIO },
    video: { use: "optional", ...VIDEO },
  },
  delivery: ourPiece("telegram"),
  notes: [
    "Free. You need a bot, which you make with @BotFather, and add it to your channel or group.",
    "A text has up to 4,096 characters. With an image or video it has up to 1,024, or it isn't sent.",
    "Only a public channel or group has a link to each post. For a private one a person is asked for it.",
    "Telegram has no alt text for images and videos sent by a bot.",
  ],
  setupUrl: "https://core.telegram.org/bots/features#botfather",
};

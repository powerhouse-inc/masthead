import { countX } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { IMAGE, LONG_LENGTH, MAX_LENGTH, VIDEO } from "./limits.js";

/**
 * Prices read on 2026-12-25 from X's own page:
 * https://docs.x.com/x-api/getting-started/pricing
 */
export const x: IntegrationModule = {
  id: "x",
  name: "X",
  category: "social",
  summary: "Post to your X account.",
  content: {
    shape: "short",
    roles: ["TEASER", "POST"],
    maxLength: MAX_LENGTH,
    // The same key and value as the connection's "Longest post".
    maxLengthFor: (settings) =>
      settings.some(({ key, value }) => key === "longPosts" && value === "yes")
        ? LONG_LENGTH
        : undefined,
    count: countX,
    links: "clickable",
    returnsLink: "always",
    canonical: false,
    image: { use: "optional", ...IMAGE },
    video: { use: "optional", ...VIDEO },
    marksAi: true,
  },
  delivery: ourPiece("x"),
  signIn: true,
  testCost: "$0.01",
  notes: [
    "X charges for every post: $0.015, and $0.20 if it has a link. A teaser always has one. Describing an image costs $0.005, and looking up your account's name $0.01. Those were X's prices on 25 December 2026.",
    "You need a developer app of your own at X and pay in advance. Without credit, X refuses the post.",
    "Posts have up to 280 characters, by X's own count: a link is worth 23, an emoji 2.",
    "If the image or video was made with AI, X labels the post accordingly.",
    "If you don't post to this channel for about six months, the sign-in ends. Open the connection and sign in again.",
    "X refuses a text that was posted shortly before. A person then has to look whether it is online.",
  ],
  setupUrl: "https://console.x.com",
};

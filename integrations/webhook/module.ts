import { countGraphemes } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";

const MEGABYTE = 1024 * 1024;

/** The limits are Masthead's own: a receiver gets whatever Masthead takes. */
export const webhook: IntegrationModule = {
  id: "webhook",
  name: "Webhook",
  category: "automation",
  summary: "Send the post to an address of yours, such as Zapier, Make or n8n.",
  content: {
    shape: "article",
    roles: ["MAIN", "TEASER", "COPY", "POST"],
    count: countGraphemes,
    links: "clickable",
    returnsLink: "sometimes",
    canonical: true,
    image: {
      use: "optional",
      types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      maxBytes: 8 * MEGABYTE,
    },
    video: {
      use: "optional",
      types: ["video/mp4"],
      maxBytes: 100 * MEGABYTE,
    },
    marksAi: true,
  },
  delivery: ourPiece("webhook"),
  notes: [
    "Free. Every request is signed, so the other side can check that it came from Masthead.",
    'When you connect, the address gets a test with the event "ping". Let your workflow continue only if the event is "post.published".',
    "Images and videos are sent as addresses, so the other side must be able to reach your Switchboard.",
    "If the other side answers with the post's address, Masthead uses it. If not, or if that link gives away the webhook's own address, a person is asked for it.",
  ],
};

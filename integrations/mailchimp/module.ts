import { countGraphemes, oneLine } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { IMAGE, PREVIEW_LENGTH, SUBJECT_LENGTH } from "./limits.js";

/**
 * Prices and limits read on 2026-12-25:
 * - https://mailchimp.com/help/about-mailchimp-pricing-plans/
 * - https://mailchimp.com/help/about-api-keys/
 */
export const mailchimp: IntegrationModule = {
  id: "mailchimp",
  name: "Mailchimp",
  category: "newsletter",
  summary: "Send the full post as an email to a Mailchimp audience.",
  content: {
    shape: "article",
    roles: ["MAIN", "COPY"],
    count: countGraphemes,
    links: "clickable",
    // The campaign's page in Mailchimp's archive.
    returnsLink: "always",
    // The email links to it, so a copy waits until the main post is online.
    canonical: true,
    audience: true,
    bodyImages: "left-out",
    title: {
      max: SUBJECT_LENGTH,
      count: (title) => oneLine(title).length,
      beyond: "refused",
    },
    excerpt: {
      max: PREVIEW_LENGTH,
      count: (excerpt) => oneLine(excerpt).length,
      beyond: "shortened",
    },
    image: { use: "optional", ...IMAGE },
    video: { use: "none" },
  },
  delivery: ourPiece("mailchimp"),
  notes: [
    "Sends an email to everybody in the audience, or to one tag or segment of it. An email can't be taken back.",
    "Mailchimp's free plan has 250 contacts and 500 emails a month, 250 a day. Larger audiences need a paid plan.",
    "You need an API key, which gives access to the whole Mailchimp account. A new key stops working after a year; then make another one and enter it here.",
    `The post's title becomes the subject, with up to ${SUBJECT_LENGTH} characters, and the summary becomes the preview text.`,
    "Readers' mail programs load the cover from your Switchboard, so it needs a public https address, and it must stay there. Pictures inside the text are left out; their descriptions are sent instead.",
    "While a post is still on its way, don't edit, rename or duplicate the campaign that Masthead made for it in Mailchimp.",
    "Mailchimp adds its own footer with your postal address and the link to unsubscribe.",
  ],
  setupUrl: "https://us1.admin.mailchimp.com/account/api/",
};

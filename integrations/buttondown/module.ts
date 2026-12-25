import { countGraphemes, oneLine } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { IMAGE, SUBJECT_LENGTH } from "./limits.js";
import { placeholdersIn } from "./title.js";

/** Prices read on 2026-12-25: https://buttondown.com/pricing */
export const buttondown: IntegrationModule = {
  id: "buttondown",
  name: "Buttondown",
  category: "newsletter",
  summary: "Send the full post as an email to your Buttondown subscribers.",
  content: {
    shape: "article",
    roles: ["MAIN", "COPY"],
    count: countGraphemes,
    links: "clickable",
    // None if the newsletter's archive isn't public.
    returnsLink: "sometimes",
    canonical: true,
    audience: true,
    bodyImages: "left-out",
    title: {
      max: SUBJECT_LENGTH,
      count: (title) => oneLine(title).length,
      beyond: "refused",
      signs: placeholdersIn,
    },
    image: { use: "optional", ...IMAGE },
    video: { use: "none" },
  },
  delivery: ourPiece("buttondown"),
  notes: [
    "Sends an email to all subscribers. An email can't be taken back.",
    "Free for the first 100 subscribers. The prices assume at most one email a day.",
    "You need an API key, which you make in Buttondown under API, Keys. You don't have to confirm its first email there: Masthead asks before it sends.",
    "While a post is still on its way, don't edit, rename or duplicate the email that Masthead made for it in Buttondown.",
    "While Buttondown's test mode is on, nobody but you would get the email, so Masthead sends nothing.",
    "Readers' mail programs load the cover from your Switchboard, so it needs a public https address, and it must stay there. Pictures inside the text are left out; their descriptions are sent instead.",
    'Buttondown writes straight quotes, "--" and "..." as typographic ones.',
    "The post's link is its page in the newsletter's archive. If the archive isn't public, there is none.",
  ],
  setupUrl: "https://buttondown.com/keys",
};

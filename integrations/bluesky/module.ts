import { countWithLink } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import {
  IMAGE,
  LINK_LENGTH,
  MAX_LENGTH,
  MAX_TAGS,
  TAG_LENGTH,
  THUMBNAIL_BYTES,
  VIDEO,
  VIDEO_SECONDS,
} from "./limits.js";
import { lostTags } from "./tags.js";

export const bluesky: IntegrationModule = {
  id: "bluesky",
  name: "Bluesky",
  category: "social",
  summary: "Post to your Bluesky account.",
  content: {
    shape: "short",
    roles: ["TEASER", "POST"],
    maxLength: MAX_LENGTH,
    count: countWithLink(LINK_LENGTH),
    tags: { max: MAX_TAGS, maxLength: TAG_LENGTH, lost: lostTags },
    links: "clickable",
    returnsLink: "always",
    canonical: false,
    // Bluesky takes 2 MB, but a teaser's card takes 1 MB as its thumbnail.
    image: { use: "optional", ...IMAGE, maxBytes: THUMBNAIL_BYTES },
    video: { use: "optional", ...VIDEO, maxSeconds: VIDEO_SECONDS },
  },
  delivery: ourPiece("bluesky"),
  notes: [
    "Free. You need an app password, which you make in Bluesky's settings.",
    "Posts have up to 300 characters, and every letter of a link counts.",
    "Images have up to 1 MB. On a teaser or copy the image becomes the thumbnail of the link's card, which has no alt text.",
    "Videos need an account with a confirmed email address.",
  ],
  setupUrl: "https://bsky.app/settings/app-passwords",
};

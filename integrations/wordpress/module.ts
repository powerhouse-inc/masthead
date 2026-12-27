import { countGraphemes } from "../../lib/text.js";
import { ourPiece } from "../piece.js";
import type { IntegrationModule } from "../types.js";
import { IMAGE } from "./limits.js";

export const wordpress: IntegrationModule = {
  id: "wordpress",
  name: "WordPress",
  category: "publishing",
  summary: "Publish the full post on your WordPress site.",
  content: {
    shape: "article",
    roles: ["MAIN", "COPY"],
    count: countGraphemes,
    links: "clickable",
    returnsLink: "always",
    // Named in a line of the text, so a copy waits for the main post's link.
    canonical: true,
    image: { use: "optional", ...IMAGE },
    video: { use: "none" },
  },
  delivery: ourPiece("wordpress"),
  notes: [
    "Free with your own WordPress site. You need an application password, and a user with the role Author or higher.",
    "WordPress itself can’t name a copy’s original to search engines. Masthead ends a copy with the line “First published at …”, which you can switch off in the connection.",
    "A post appears under your name, the one of the connected user, and in the site’s default category.",
    "A picture is public on your site as soon as it is uploaded, a moment before the post. If WordPress refuses the post, Masthead deletes the picture again.",
    "How large an image may be is set by your server.",
    "On WordPress.com, application passwords work only on plans that allow plugins.",
  ],
};

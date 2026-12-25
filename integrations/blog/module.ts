import { countGraphemes } from "../../lib/text.js";
import type { IntegrationModule } from "../types.js";

const MEGABYTE = 1024 * 1024;

export const blog: IntegrationModule = {
  id: "blog",
  name: "Blog",
  category: "publishing",
  summary: "Publish the full post on your publication's own blog.",
  content: {
    shape: "article",
    roles: ["MAIN", "COPY"],
    count: countGraphemes,
    links: "clickable",
    returnsLink: "always",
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
  },
  delivery: { kind: "blog" },
  notes: ["Built in and free. There is nothing to connect."],
};

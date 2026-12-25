/**
 * Places that the sample posts go to and that have no module of their own yet.
 * An entry goes once the real one is in `integrations/registry.ts`, which wins.
 */
import { modules as real } from "../../../integrations/registry.js";
import type { IntegrationModule } from "../../../integrations/types.js";
import { countGraphemes, countWithLink, countX } from "../../../lib/text.js";

const MEGABYTE = 1024 * 1024;

function social(
  id: string,
  name: string,
  maxLength: number,
  count: IntegrationModule["content"]["count"],
): IntegrationModule {
  return {
    id,
    name,
    category: id === "discord" ? "community" : "social",
    summary: `Short posts, with up to ${maxLength} characters.`,
    content: {
      shape: "short",
      roles: ["TEASER", "POST"],
      maxLength,
      count,
      links: "clickable",
      returnsLink: "always",
      canonical: false,
      image: {
        use: "optional",
        types: ["image/jpeg", "image/png", "image/webp"],
        maxBytes: 5 * MEGABYTE,
      },
      video: { use: "none" },
    },
    delivery: {
      kind: "piece",
      pieceName: `sample-${id}`,
      pieceVersion: "0.0.0",
      actionName: "publish",
    },
    notes: [],
  };
}

const pretended = [
  social("x", "X", 280, countX),
  social("linkedin", "LinkedIn", 3000, countGraphemes),
  social("bluesky", "Bluesky", 300, countGraphemes),
  social("mastodon", "Mastodon", 500, countWithLink(23)),
  social("discord", "Discord", 2000, countGraphemes),
];

export const sampleModules: readonly IntegrationModule[] = [
  ...real,
  ...pretended.filter(({ id }) => !real.some((module) => module.id === id)),
];

/** The preview of each module. One without its own gets one by its shape. */
import type { ComponentType } from "react";
import type { IntegrationModule } from "../../../../../integrations/types.js";
import { Blog } from "./Blog.js";
import { Discord, Slack, Telegram } from "./Chat.js";
import { Article, Newsletter, Short } from "./General.js";
import { Bluesky, LinkedIn, Mastodon, X } from "./Social.js";
import type { PreviewProps } from "./types.js";

const OWN: Partial<Record<string, ComponentType<PreviewProps>>> = {
  blog: Blog,
  x: X,
  linkedin: LinkedIn,
  bluesky: Bluesky,
  mastodon: Mastodon,
  telegram: Telegram,
  discord: Discord,
  slack: Slack,
};

export function previewOf({
  id,
  category,
  content,
}: IntegrationModule): ComponentType<PreviewProps> {
  const own = OWN[id];
  if (own) return own;
  if (content.shape === "short") return Short;
  return category === "newsletter" && content.audience ? Newsletter : Article;
}

/**
 * Every integration module. Adding one changes no other file of the app. Only
 * descriptions are listed here, so the browser can load it.
 */
import { blog } from "./blog/module.js";
import { bluesky } from "./bluesky/module.js";
import { discord } from "./discord/module.js";
import { mastodon } from "./mastodon/module.js";
import { slack } from "./slack/module.js";
import { substack } from "./substack/module.js";
import { telegram } from "./telegram/module.js";
import type { IntegrationModule } from "./types.js";
import { webhook } from "./webhook/module.js";

export const modules: readonly IntegrationModule[] = [
  blog,
  substack,
  mastodon,
  webhook,
  bluesky,
  telegram,
  discord,
  slack,
];

export function moduleById(id: string): IntegrationModule | undefined {
  return modules.find((module) => module.id === id);
}

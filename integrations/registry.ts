/**
 * Every integration module. Adding one changes no other file of the app. Only
 * descriptions are listed here, so the browser can load it.
 */
import { mediumImport } from "./medium-import/module.js";
import { medium } from "./medium/module.js";
import { hashnode } from "./hashnode/module.js";
import { ghost } from "./ghost/module.js";
import { wordpress } from "./wordpress/module.js";
import { dev } from "./dev/module.js";
import { blog } from "./blog/module.js";
import { bluesky } from "./bluesky/module.js";
import { buttondown } from "./buttondown/module.js";
import { discord } from "./discord/module.js";
import { linkedin } from "./linkedin/module.js";
import { mailchimp } from "./mailchimp/module.js";
import { mastodon } from "./mastodon/module.js";
import { slack } from "./slack/module.js";
import { substack } from "./substack/module.js";
import { telegram } from "./telegram/module.js";
import type { IntegrationModule } from "./types.js";
import { webhook } from "./webhook/module.js";
import { x } from "./x/module.js";

export const modules: readonly IntegrationModule[] = [
  blog,
  substack,
  mastodon,
  dev,
  wordpress,
  ghost,
  hashnode,
  medium,
  mediumImport,
  webhook,
  bluesky,
  telegram,
  discord,
  slack,
  x,
  linkedin,
  mailchimp,
  buttondown,
];

export function moduleById(id: string): IntegrationModule | undefined {
  return modules.find((module) => module.id === id);
}

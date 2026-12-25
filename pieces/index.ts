// The pieces this package ships: what each is called and where the node build
// emits its module. A piece's version is this package's.
import type { PackagePiece } from "@powerhousedao/pieces-framework";

export const pieces: PackagePiece[] = [
  {
    name: "@froid1911/piece-masthead-webhook",
    entry: "dist/node/pieces/webhook/index.mjs",
  },
  {
    name: "@froid1911/piece-masthead-mastodon",
    entry: "dist/node/pieces/mastodon/index.mjs",
  },
  {
    name: "@froid1911/piece-masthead-bluesky",
    entry: "dist/node/pieces/bluesky/index.mjs",
  },
  {
    name: "@froid1911/piece-masthead-telegram",
    entry: "dist/node/pieces/telegram/index.mjs",
  },
  {
    name: "@froid1911/piece-masthead-discord",
    entry: "dist/node/pieces/discord/index.mjs",
  },
  {
    name: "@froid1911/piece-masthead-slack",
    entry: "dist/node/pieces/slack/index.mjs",
  },
  {
    name: "@froid1911/piece-masthead-linkedin",
    entry: "dist/node/pieces/linkedin/index.mjs",
  },
  {
    name: "@froid1911/piece-masthead-mailchimp",
    entry: "dist/node/pieces/mailchimp/index.mjs",
  },
  {
    name: "@froid1911/piece-masthead-buttondown",
    entry: "dist/node/pieces/buttondown/index.mjs",
  },
  {
    name: "@froid1911/piece-masthead-x",
    entry: "dist/node/pieces/x/index.mjs",
  },
];

export default pieces;

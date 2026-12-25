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
];

export default pieces;

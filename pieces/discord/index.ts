import { createPiece } from "@powerhousedao/pieces-framework";
import { discordPublishAction } from "./lib/actions/publish.js";
import { discordAuth } from "./lib/auth.js";
import { DISCORD_LOGO } from "./lib/logo.js";

export const discord = createPiece({
  displayName: "Masthead: Discord",
  description: "Posts to a Discord channel.",
  auth: discordAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: DISCORD_LOGO,
  authors: [],
  actions: [discordPublishAction],
  triggers: [],
});

export default discord;

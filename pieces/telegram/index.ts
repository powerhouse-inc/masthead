import { createPiece } from "@powerhousedao/pieces-framework";
import { telegramPublishAction } from "./lib/actions/publish.js";
import { telegramAuth } from "./lib/auth.js";
import { TELEGRAM_LOGO } from "./lib/logo.js";

export const telegram = createPiece({
  displayName: "Masthead: Telegram",
  description: "Posts to a Telegram channel or group.",
  auth: telegramAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: TELEGRAM_LOGO,
  authors: [],
  actions: [telegramPublishAction],
  triggers: [],
});

export default telegram;

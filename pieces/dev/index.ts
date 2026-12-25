import { createPiece } from "@powerhousedao/pieces-framework";
import { devPublishAction } from "./lib/actions/publish.js";
import { devAuth } from "./lib/auth.js";
import { DEV_LOGO } from "./lib/logo.js";

export const dev = createPiece({
  displayName: "Masthead: DEV",
  description: "Publishes articles on DEV (dev.to).",
  auth: devAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: DEV_LOGO,
  authors: [],
  actions: [devPublishAction],
  triggers: [],
});

export default dev;

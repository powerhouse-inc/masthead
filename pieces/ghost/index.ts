import { createPiece } from "@powerhousedao/pieces-framework";
import { ghostPublishAction } from "./lib/actions/publish.js";
import { ghostAuth } from "./lib/auth.js";
import { GHOST_LOGO } from "./lib/logo.js";

export const ghost = createPiece({
  displayName: "Masthead: Ghost",
  description: "Publishes posts on a Ghost site.",
  auth: ghostAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: GHOST_LOGO,
  authors: [],
  actions: [ghostPublishAction],
  triggers: [],
});

export default ghost;

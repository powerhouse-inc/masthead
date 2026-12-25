import { createPiece } from "@powerhousedao/pieces-framework";
import { xPublishAction } from "./lib/actions/publish.js";
import { xAuth } from "./lib/auth.js";
import { X_LOGO } from "./lib/logo.js";

export const x = createPiece({
  displayName: "Masthead: X",
  description: "Posts to your X account.",
  auth: xAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: X_LOGO,
  authors: [],
  actions: [xPublishAction],
  triggers: [],
});

export default x;

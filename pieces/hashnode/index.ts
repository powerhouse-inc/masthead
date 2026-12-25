import { createPiece } from "@powerhousedao/pieces-framework";
import { hashnodePublishAction } from "./lib/actions/publish.js";
import { hashnodeAuth } from "./lib/auth.js";
import { HASHNODE_LOGO } from "./lib/logo.js";

export const hashnode = createPiece({
  displayName: "Masthead: Hashnode",
  description: "Publishes posts on a Hashnode blog.",
  auth: hashnodeAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: HASHNODE_LOGO,
  authors: [],
  actions: [hashnodePublishAction],
  triggers: [],
});

export default hashnode;

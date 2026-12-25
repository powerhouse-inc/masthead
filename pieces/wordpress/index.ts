import { createPiece } from "@powerhousedao/pieces-framework";
import { wordpressPublishAction } from "./lib/actions/publish.js";
import { wordpressAuth } from "./lib/auth.js";
import { WORDPRESS_LOGO } from "./lib/logo.js";

export const wordpress = createPiece({
  displayName: "Masthead: WordPress",
  description: "Publishes posts on a WordPress site.",
  auth: wordpressAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: WORDPRESS_LOGO,
  authors: [],
  actions: [wordpressPublishAction],
  triggers: [],
});

export default wordpress;

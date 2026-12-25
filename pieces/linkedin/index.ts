import { createPiece } from "@powerhousedao/pieces-framework";
import { linkedinPublishAction } from "./lib/actions/publish.js";
import { linkedinAuth } from "./lib/auth.js";
import { LINKEDIN_LOGO } from "./lib/logo.js";

export const linkedin = createPiece({
  displayName: "Masthead: LinkedIn",
  description: "Posts to your own LinkedIn profile.",
  auth: linkedinAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: LINKEDIN_LOGO,
  authors: [],
  actions: [linkedinPublishAction],
  triggers: [],
});

export default linkedin;

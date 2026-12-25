import { createPiece } from "@powerhousedao/pieces-framework";
import { buttondownPublishAction } from "./lib/actions/publish.js";
import { buttondownAuth } from "./lib/auth.js";
import { BUTTONDOWN_LOGO } from "./lib/logo.js";

export const buttondown = createPiece({
  displayName: "Masthead: Buttondown",
  description: "Sends an email to your Buttondown subscribers.",
  auth: buttondownAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: BUTTONDOWN_LOGO,
  authors: [],
  actions: [buttondownPublishAction],
  triggers: [],
});

export default buttondown;

import { createPiece } from "@powerhousedao/pieces-framework";
import { mailchimpPublishAction } from "./lib/actions/publish.js";
import { mailchimpAuth } from "./lib/auth.js";
import { MAILCHIMP_LOGO } from "./lib/logo.js";

export const mailchimp = createPiece({
  displayName: "Masthead: Mailchimp",
  description: "Sends an email to a Mailchimp audience.",
  auth: mailchimpAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: MAILCHIMP_LOGO,
  authors: [],
  actions: [mailchimpPublishAction],
  triggers: [],
});

export default mailchimp;

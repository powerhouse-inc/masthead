import { createPiece } from "@powerhousedao/pieces-framework";
import { webhookPublishAction } from "./lib/actions/publish.js";
import { webhookAuth } from "./lib/auth.js";
import { WEBHOOK_LOGO } from "./lib/logo.js";

export const webhook = createPiece({
  displayName: "Masthead: Webhook",
  description:
    "Sends a post to an address of yours, signed. Works with Zapier, Make and n8n.",
  auth: webhookAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: WEBHOOK_LOGO,
  authors: [],
  actions: [webhookPublishAction],
  triggers: [],
});

export default webhook;

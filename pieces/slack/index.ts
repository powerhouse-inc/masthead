import { createPiece } from "@powerhousedao/pieces-framework";
import { slackPublishAction } from "./lib/actions/publish.js";
import { slackAuth } from "./lib/auth.js";
import { SLACK_LOGO } from "./lib/logo.js";

export const slack = createPiece({
  displayName: "Masthead: Slack",
  description: "Posts to a channel of a Slack workspace.",
  auth: slackAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: SLACK_LOGO,
  authors: [],
  actions: [slackPublishAction],
  triggers: [],
});

export default slack;

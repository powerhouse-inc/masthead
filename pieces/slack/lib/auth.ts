import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { call, channelOf, jsonOf, type SlackSignIn } from "./api.js";

/** Whose token this is, and what it may do. */
async function whoIs(auth: SlackSignIn) {
  const answer = await call(auth, "auth.test", { timeoutMs: 8000 });
  const granted = answer.headers["x-oauth-scopes"];
  const scopes =
    typeof granted === "string" ? granted.split(/\s*,\s*/) : undefined;
  const team = jsonOf(answer)?.team;
  return { scopes, team: typeof team === "string" ? team : "" };
}

/**
 * The channel, if the app may look at it: that needs `channels:read`, or
 * `groups:read` for a private one, which posting doesn't.
 */
async function channelInfo(auth: SlackSignIn) {
  try {
    const query = new URLSearchParams({ channel: channelOf(auth) });
    const answer = await call(auth, `conversations.info?${query}`, {
      method: "GET",
      timeoutMs: 8000,
    });
    return jsonOf(answer)?.channel as
      | { name?: string; is_member?: boolean; is_archived?: boolean }
      | undefined;
  } catch (error) {
    if (error instanceof PostRefused && error.said === "missing_scope") {
      return undefined;
    }
    throw error;
  }
}

async function check(auth: SlackSignIn) {
  channelOf(auth);
  const { scopes } = await whoIs(auth);
  if (
    scopes &&
    !["chat:write", "files:write"].every((s) => scopes.includes(s))
  ) {
    throw new PostRefused(
      "The app lacks a permission. Under OAuth & Permissions, add chat:write and files:write, install the app again and copy the token.",
    );
  }
  if (!scopes?.some((scope) => /^(?:channels|groups):read$/.test(scope)))
    return;
  const channel = await channelInfo(auth);
  if (channel?.is_archived) {
    throw new PostRefused("The channel is archived. Choose another one.");
  }
  if (channel?.is_member === false) {
    throw new PostRefused(
      "The app isn't in the channel. In the channel, write /invite @ and your app's name.",
    );
  }
}

async function account(auth: SlackSignIn) {
  const { scopes, team } = await whoIs(auth);
  const mayLook = scopes?.some((s) => /^(?:channels|groups):read$/.test(s));
  const name = mayLook ? (await channelInfo(auth))?.name : undefined;
  return name ? `#${name} in ${team}` : team;
}

// Read on 2026-12-25:
// - https://docs.slack.dev/app-management/quickstart-app-settings
// - https://docs.slack.dev/messaging/formatting-message-text#linking-channels:
//   the channel's id in its address
const props = {
  botToken: PieceAuth.SecretText({
    displayName: "Bot token",
    description:
      "Open https://api.slack.com/apps and press Create New App. Choose Pick features, press Continue, enter a name such as Masthead, choose your workspace, press Continue until you can press Create, and press it (and Create Anyway, if Slack asks). Then, under OAuth & Permissions, add chat:write and files:write to the Bot Token Scopes, press Install to Workspace, and copy the bot token, which starts with xoxb-. Guide: https://docs.slack.dev/app-management/quickstart-app-settings",
    required: true,
  }),
  channel: Property.ShortText({
    displayName: "Channel id",
    description:
      "Open Slack in your browser and go to the channel. The id is the last part of the address, such as C0123ABCD in app.slack.com/client/E123ABC456/C0123ABCD. Then write /invite @ and your app's name in the channel.",
    required: true,
  }),
  allowEveryone: Property.Checkbox({
    displayName: "Let @channel, @here and @everyone notify people",
    description:
      "Off: they are shown as text. Turn it on only if posts should ping the channel.",
    required: false,
    defaultValue: false,
  }),
};

export const slackAuth = PieceAuth.CustomAuth({
  description:
    "Masthead posts through a Slack app of your own, which needs chat:write to post and files:write to send images and videos. If you also add channels:read (groups:read for a private channel), connecting checks that the app is in the channel.",
  required: true,
  props,
  ...connectionChecks<SlackSignIn>({ props, check, account }),
});

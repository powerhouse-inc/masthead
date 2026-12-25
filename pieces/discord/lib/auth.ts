import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { type DiscordSignIn, webhookInfo } from "./api.js";

const props = {
  // Whoever knows it can post to the channel.
  // https://support.discord.com/hc/en-us/articles/228383668, read 2026-12-25
  webhookUrl: PieceAuth.SecretText({
    displayName: "Webhook address",
    description:
      "In Discord, open your server's settings, then Integrations, and press Create Webhook. Choose the channel to post to, and copy the webhook's address. Help: https://support.discord.com/hc/en-us/articles/228383668",
    required: true,
  }),
  allowEveryone: Property.Checkbox({
    displayName: "Let @everyone and @here notify people",
    description:
      "Off: they are shown as text. Turn it on only if posts should ping the channel.",
    required: false,
    defaultValue: false,
  }),
};

export const discordAuth = PieceAuth.CustomAuth({
  description:
    "Masthead posts through a webhook of one channel. It can do nothing else on your server. You need the permission to manage webhooks to make one.",
  required: true,
  props,
  ...connectionChecks<DiscordSignIn>({
    props,
    check: webhookInfo,
    account: async (auth) => (await webhookInfo(auth)).name,
  }),
});

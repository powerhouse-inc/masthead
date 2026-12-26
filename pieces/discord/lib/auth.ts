import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { type DiscordSignIn, webhookInfo } from "./api.js";

const props = {
  // Whoever knows it can post to the channel.
  // https://support.discord.com/hc/en-us/articles/228383668, read 2026-12-25
  webhookUrl: PieceAuth.SecretText({
    displayName: "Webhook address",
    description:
      "Whoever knows it can post to the channel, so treat it like a password.",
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
    "Masthead posts through a webhook, which is an address for one channel. That is free, and it can do nothing else on your server. 1. Open Discord as somebody who may manage webhooks on your server. 2. Open your server's settings, then Integrations, and press Create Webhook. 3. Choose the channel to post to. 4. Copy the webhook's address and paste it into this form.",
  required: true,
  props,
  ...connectionChecks<DiscordSignIn>({
    props,
    check: webhookInfo,
    account: async (auth) => (await webhookInfo(auth)).name,
  }),
});

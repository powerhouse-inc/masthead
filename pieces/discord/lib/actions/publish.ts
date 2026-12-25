import {
  ALT_LENGTH,
  IMAGE,
  MAX_LENGTH,
  VIDEO,
} from "../../../../integrations/discord/limits.js";
import { escaped } from "../../../../integrations/discord/markdown.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { checkAnswer, request } from "../../../shared/http.js";
import { fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { DISCORD, jsonOf, webhookInfo, webhookOf } from "../api.js";
import { discordAuth } from "../auth.js";

function checkMessage({ text, media }: PublishInput): void {
  if (text.trim() === "" && media.length === 0) {
    throw new PostRefused("There is nothing to post. Write a text.");
  }
  if (escaped(text).length > MAX_LENGTH) {
    throw new PostRefused(
      "Discord takes up to 2,000 characters. Nothing was posted. Shorten the text.",
    );
  }
  if (media.some(({ alt }) => alt.length > ALT_LENGTH)) {
    throw new PostRefused(
      "Discord takes alt text of up to 1,024 characters. Nothing was posted. Shorten it.",
    );
  }
}

export const discordPublishAction = publishAction({
  auth: discordAuth,
  // Loading 60, asking 10 and posting 180 seconds.
  timeoutSeconds: 300,
  async publish({ auth, input }) {
    checkMessage(input);
    const { address, thread } = webhookOf(auth.props);
    const files = await Promise.all(
      input.media.map((item) =>
        fetchMedia(item, item.kind === "IMAGE" ? IMAGE : VIDEO),
      ),
    );
    // The link to a message needs the server's id.
    const { guild } = await webhookInfo(auth.props);

    const message = {
      content: escaped(input.text),
      // Members and roles are never notified.
      allowed_mentions: {
        parse: auth.props.allowEveryone === true ? ["everyone"] : [],
      },
    };
    let body;
    if (files.length === 0) {
      body = { json: message };
    } else {
      const form = new FormData();
      const attachments = files.map((file, index) => ({
        id: index,
        filename: file.name,
        description: input.media[index].alt,
      }));
      form.set("payload_json", JSON.stringify({ ...message, attachments }));
      files.forEach((file, index) => form.set(`files[${index}]`, file));
      body = { form };
    }
    const query = new URLSearchParams({
      // Without it, Discord answers before the message is saved.
      wait: "true",
      ...(thread ? { thread_id: thread } : {}),
    });

    // The one request that puts the post online. It is never sent twice.
    const answer = await request({
      method: "POST",
      url: `${address}?${query}`,
      ...body,
      timeoutMs: files.length > 0 ? 180_000 : 30_000,
    });
    checkAnswer(answer, DISCORD);

    return afterPosting(() => {
      const { id, channel_id: channel } = jsonOf(answer) ?? {};
      if (typeof id !== "string") {
        throw new Unclear(
          "Discord took the post, but its answer can't be read.",
        );
      }
      // The form of "Copy Message Link": server, channel, message.
      const url =
        typeof guild === "string" && typeof channel === "string"
          ? `https://discord.com/channels/${guild}/${channel}/${id}`
          : null;
      return { id, url };
    });
  },
});

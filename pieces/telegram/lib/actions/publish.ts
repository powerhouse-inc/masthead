import {
  CAPTION_LENGTH,
  IMAGE,
  lengthOf,
  MAX_LENGTH,
  VIDEO,
} from "../../../../integrations/telegram/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { checkAnswer, request } from "../../../shared/http.js";
import { fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { chatOf, messageOf, methodUrl, TELEGRAM } from "../api.js";
import { telegramAuth } from "../auth.js";

/** What can't go out as one message. A second one would be a second post. */
function checkMessage({ text, media }: PublishInput): void {
  if (media.length > 1) {
    throw new PostRefused(
      "Masthead sends one image or video to Telegram. Nothing was posted. Choose one.",
    );
  }
  if (media.length === 0 && text.trim() === "") {
    throw new PostRefused("There is nothing to post. Write a text.");
  }
  if (media.length === 1 && lengthOf(text) > CAPTION_LENGTH) {
    throw new PostRefused(
      "With an image or video, Telegram takes up to 1,024 characters. Nothing was posted. Shorten the text, or leave the file out.",
    );
  }
  if (lengthOf(text) > MAX_LENGTH) {
    throw new PostRefused(
      "Telegram takes up to 4,096 characters. Nothing was posted. Shorten the text.",
    );
  }
}

export const telegramPublishAction = publishAction({
  auth: telegramAuth,
  // Loading 60 and posting 180 seconds.
  timeoutSeconds: 300,
  async publish({ auth, input }) {
    checkMessage(input);
    const chat = chatOf(auth.props.chat);
    const item = input.media.at(0);
    const kind = item?.kind === "VIDEO" ? "video" : "photo";
    const method = !item
      ? "sendMessage"
      : kind === "video"
        ? "sendVideo"
        : "sendPhoto";
    const url = methodUrl(auth.props, method);

    let body;
    if (item) {
      const file = await fetchMedia(item, kind === "video" ? VIDEO : IMAGE);
      const form = new FormData();
      form.set("chat_id", chat);
      // No parse mode: the text stays as it is, and Telegram finds its links.
      form.set("caption", input.text);
      form.set(kind, file);
      body = { form };
    } else {
      body = {
        json: {
          chat_id: chat,
          text: input.text,
          ...(input.link ? { link_preview_options: { url: input.link } } : {}),
        },
      };
    }

    // The one request that puts the post online. Telegram has no idempotency
    // key, so it is never sent twice.
    const answer = await request({
      method: "POST",
      url,
      ...body,
      timeoutMs: item ? 180_000 : 30_000,
    });
    checkAnswer(answer, TELEGRAM);

    return afterPosting(() => {
      const message = messageOf(answer);
      const id = message?.message_id;
      if (typeof id !== "number") {
        throw new Unclear(
          "Telegram took the post, but its answer can't be read.",
        );
      }
      // Only public channels and groups have an address for each message:
      // https://core.telegram.org/api/links#message-links
      const { type, username } = message?.chat ?? {};
      const isPublic =
        (type === "channel" || type === "supergroup") &&
        typeof username === "string";
      return {
        id: String(id),
        url: isPublic ? `https://t.me/${username}/${id}` : null,
      };
    });
  },
});

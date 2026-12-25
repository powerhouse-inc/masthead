import {
  ALT_LENGTH,
  IMAGE,
  MAX_LENGTH,
  VIDEO,
} from "../../../../integrations/slack/limits.js";
import { escaped } from "../../../../integrations/slack/text.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { httpsUrl } from "../../../shared/http.js";
import { fetchMedia } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import { call, channelOf, jsonOf, type SlackSignIn } from "../api.js";
import { slackAuth } from "../auth.js";
import { blocksOf } from "../blocks.js";
import { upload } from "../upload.js";

function checkMessage({ text, media }: PublishInput): void {
  if (text.trim() === "" && media.length === 0) {
    throw new PostRefused("There is nothing to post. Write a text.");
  }
  if (escaped(text).length > MAX_LENGTH) {
    throw new PostRefused(
      "Slack takes up to 4,000 characters in one message. Nothing was posted. Shorten the text.",
    );
  }
  if (media.some(({ alt }) => alt.length > ALT_LENGTH)) {
    throw new PostRefused(
      "Slack takes alt text of up to 1,000 characters. Nothing was posted. Shorten it.",
    );
  }
}

/**
 * When a shared file's message was posted, if Slack says it already.
 * https://docs.slack.dev/reference/objects/file-object
 */
function shareOf(file: unknown, channel: string): string | undefined {
  const shares = (file as { shares?: unknown } | undefined)?.shares as
    | Record<string, Record<string, { ts?: unknown }[]> | undefined>
    | undefined;
  const ts = (shares?.public?.[channel] ?? shares?.private?.[channel])?.[0]?.ts;
  return typeof ts === "string" ? ts : undefined;
}

/** The message's address, or null. The post is online either way. */
async function permalink(auth: SlackSignIn, channel: string, ts: string) {
  try {
    const query = new URLSearchParams({ channel, message_ts: ts });
    const answer = await call(auth, `chat.getPermalink?${query}`, {
      method: "GET",
      timeoutMs: 10_000,
    });
    return httpsUrl(jsonOf(answer)?.permalink);
  } catch {
    return null;
  }
}

export const slackPublishAction = publishAction({
  auth: slackAuth,
  // Loading 60, uploading 135, posting 30 and asking for the link 10 seconds.
  timeoutSeconds: 300,
  async publish({ auth, input }) {
    checkMessage(input);
    const channel = channelOf(auth.props);
    // A file may come without a text, and then there is no block.
    const blocks =
      input.text.trim() === ""
        ? undefined
        : blocksOf(input.text, auth.props.allowEveryone === true);
    const files = await Promise.all(
      input.media.map((item) =>
        fetchMedia(item, item.kind === "IMAGE" ? IMAGE : VIDEO),
      ),
    );
    const ids: string[] = [];
    for (const [index, file] of files.entries()) {
      ids.push(await upload(auth.props, file, input.media[index].alt));
    }

    // The one request that puts the post online: with files it is the one that
    // completes their upload, which shares them with the text. It is never sent
    // twice.
    const answer =
      ids.length > 0
        ? await call(auth.props, "files.completeUploadExternal", {
            // As a form, which is how Slack documents `blocks` here. With an
            // `initial_comment`, which is markup, they would be ignored.
            form: new URLSearchParams({
              // The file's name: the post's title isn't part of the message.
              files: JSON.stringify(
                ids.map((id, index) => ({ id, title: files[index].name })),
              ),
              channel_id: channel,
              ...(blocks ? { blocks: JSON.stringify(blocks) } : {}),
            }),
          })
        : await call(auth.props, "chat.postMessage", {
            json: {
              channel,
              // For notifications; the message shows the blocks.
              text: escaped(input.text),
              blocks,
              mrkdwn: false,
            },
          });

    const posted = await afterPosting(() => {
      const json = jsonOf(answer);
      if (ids.length === 0) {
        const ts = json?.ts;
        if (typeof ts !== "string") {
          throw new Unclear(
            "Slack took the post, but its answer can't be read.",
          );
        }
        return { id: ts, ts };
      }
      // Slack shares a file in the background, so it may not say where yet.
      const ts = shareOf((json?.files as unknown[] | undefined)?.[0], channel);
      return { id: ts ?? ids[0], ts };
    });
    const url = posted.ts
      ? await permalink(auth.props, channel, posted.ts)
      : null;
    return { id: posted.id, url };
  },
});

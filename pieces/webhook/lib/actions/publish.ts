import { afterPosting } from "../../../shared/errors.js";
import { checkAnswer, httpsUrl } from "../../../shared/http.js";
import { publishAction } from "../../../shared/publish.js";
import { webhookAuth } from "../auth.js";
import { deliver, RECEIVER } from "../deliver.js";

export const webhookPublishAction = publishAction({
  auth: webhookAuth,
  timeoutSeconds: 60,
  async publish({ auth, input }) {
    const { link = null, canonicalUrl = null, ...rest } = input;
    // The one request that puts the post online.
    const answer = await deliver(
      auth.props,
      { event: "post.published", ...rest, link, canonicalUrl },
      {
        headers: { "X-Masthead-Delivery": input.deliveryId },
        timeoutMs: 45_000,
      },
    );
    checkAnswer(answer, RECEIVER);

    return afterPosting(() => {
      const said = answer.json as { id?: unknown; url?: unknown } | null;
      const id = typeof said?.id === "number" ? String(said.id) : said?.id;
      return {
        id: typeof id === "string" && id !== "" ? id : input.deliveryId,
        url: httpsUrl(said?.url),
      };
    });
  },
});

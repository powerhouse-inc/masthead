import {
  IMAGE,
  SUBJECT_LENGTH,
} from "../../../../integrations/buttondown/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { httpsUrl } from "../../../shared/http.js";
import { coverForEmail, type MediaItem } from "../../../shared/media.js";
import { publishAction } from "../../../shared/publish.js";
import {
  type ButtondownSignIn,
  call,
  newsletterOf,
  resultsOf,
} from "../api.js";
import { buttondownAuth } from "../auth.js";
import {
  hasPlaceholder,
  imageInMarkdown,
  markdownForEmail,
} from "../markdown.js";

interface Email {
  id?: unknown;
  status?: string;
  absolute_url?: unknown;
  metadata?: Record<string, unknown>;
}

/** https://docs.buttondown.com/api-emails-introduction, "Statuses" */
const GOES_OUT = [
  "about_to_send",
  "in_flight",
  "throttled",
  "sent",
  "resending",
];

const stuck = () =>
  new Unclear(
    "Buttondown has this email, but it isn't clear whether readers got it. Look in Buttondown under Emails.",
  );

/** The subject, or a refusal if it can't be sent as it is. */
function subjectOf({ title }: PublishInput): string {
  const subject = title.replace(/\s+/g, " ").trim();
  if (subject.length > SUBJECT_LENGTH) {
    throw new PostRefused(
      `The title has ${subject.length} characters, and Buttondown takes ${SUBJECT_LENGTH}. Nothing was sent. Shorten the title.`,
    );
  }
  if (hasPlaceholder(subject)) {
    throw new PostRefused(
      "Buttondown would read {{, {% or {# in the title as a placeholder. Nothing was sent. Take it out.",
    );
  }
  return subject;
}

/** What an email holds, apart from its status. */
function contentOf(
  input: PublishInput,
  subject: string,
  cover: MediaItem | undefined,
) {
  const body = [
    // It keeps Buttondown from guessing.
    "<!-- buttondown-editor-mode: plaintext -->",
    cover && imageInMarkdown(cover.alt, cover.url),
    markdownForEmail(input.markdown),
  ];
  return {
    subject,
    body: body.filter(Boolean).join("\n\n"),
    description: input.excerpt.trim(),
    canonical_url: input.canonicalUrl ?? "",
    image: cover?.url ?? "",
    metadata: { masthead_delivery: input.deliveryId },
  };
}

/** The email that an earlier run made for the same delivery, if there is one. */
async function madeBefore(
  signIn: ButtondownSignIn,
  deliveryId: string,
): Promise<Email | undefined> {
  const answer = await call(signIn, {
    method: "GET",
    path: "/emails?ordering=-creation_date&excluded_fields=body",
    timeoutMs: 30_000,
  });
  return resultsOf<Email>(answer).find(
    ({ metadata }) => metadata?.masthead_delivery === deliveryId,
  );
}

export const buttondownPublishAction = publishAction({
  auth: buttondownAuth,
  // The cover 60, looking up 50, the draft 20, sending 60.
  timeoutSeconds: 220,
  async publish({ auth, input }) {
    const signIn = auth.props;
    const subject = subjectOf(input);
    const cover = await coverForEmail(input.media, IMAGE);
    const { archive_visibility } = await newsletterOf(signIn);
    const published = ({ id, absolute_url }: Email) => ({
      id: String(id),
      url:
        archive_visibility === undefined || archive_visibility === "enabled"
          ? httpsUrl(absolute_url)
          : null,
    });

    const before = await madeBefore(signIn, input.deliveryId);
    if (before && before.status !== "draft") {
      if (GOES_OUT.includes(String(before.status))) return published(before);
      throw stuck();
    }

    /** Saves the email as a draft and sends it. */
    const send = async () => {
      // A draft reaches nobody, and whatever is wrong with the email shows here.
      const saved = await call(signIn, {
        method: before ? "PATCH" : "POST",
        path: before
          ? `/emails/${encodeURIComponent(String(before.id))}`
          : "/emails",
        json: {
          // An earlier draft keeps its status: another run may be sending it.
          ...(before ? {} : { status: "draft" }),
          ...contentOf(input, subject, cover),
        },
      });
      const draft = (saved.json ?? {}) as Email;
      if (typeof draft.id !== "string" || draft.id === "") {
        throw new Unclear(
          "Buttondown's answer can't be read. Nothing was sent.",
        );
      }

      // The one request that sends the email.
      const answer = await call(signIn, {
        method: "PATCH",
        path: `/emails/${encodeURIComponent(draft.id)}`,
        headers: {
          // Buttondown runs a request with the same key only once.
          "X-Idempotency-Key": input.deliveryId,
          // Creating an email that goes out at once needs this for the first
          // one of each key, and changing a draft doesn't:
          // https://buttondown.com/blog/2026-03-07-safer-email-api-defaults
          // It is sent anyway, so that no email fails when it is due. People
          // confirmed this email when they approved it.
          "X-Buttondown-Live-Dangerously": "true",
        },
        json: { status: "about_to_send" },
        timeoutMs: 60_000,
      });

      return afterPosting(() => {
        const email = (answer.json ?? {}) as Email;
        if (!GOES_OUT.includes(String(email.status))) throw stuck();
        return published({ ...draft, ...email });
      });
    };

    // Buttondown may still be working on a request of the earlier run.
    return before
      ? afterPosting(
          send,
          "An earlier try may have sent this email already. Look in Buttondown under Emails before you send it again. This try failed:",
        )
      : send();
  },
});

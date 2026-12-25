import {
  IMAGE,
  SUBJECT_LENGTH,
} from "../../../../integrations/buttondown/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { httpsUrl } from "../../../shared/http.js";
import { coverForEmail, type MediaItem } from "../../../shared/media.js";
import {
  type Found,
  type Published,
  publishAction,
} from "../../../shared/publish.js";
import {
  type ButtondownSignIn,
  call,
  checkTestMode,
  type Newsletter,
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

/**
 * An email that goes out or has gone out, with its page in the archive if that
 * is public. If it got stuck, a person has to look.
 */
function published(
  { id, status, absolute_url }: Email,
  newsletter: Newsletter | undefined,
): Published {
  if (!GOES_OUT.includes(String(status))) {
    throw new Unclear(
      "Buttondown has this email, but it isn't clear whether readers got it. Look in Buttondown under Emails.",
    );
  }
  const { archive_visibility: archive = "enabled" } = newsletter ?? {};
  const isPublic = newsletter !== undefined && archive === "enabled";
  return { id: String(id), url: isPublic ? httpsUrl(absolute_url) : null };
}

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

const DAY = 24 * 60 * 60_000;
/** Older emails aren't from an earlier try. */
const DAYS_BACK = 60;
const MAX_PAGES = 5;

/** The emails for this delivery, the newest first. */
async function emailsFor(
  signIn: ButtondownSignIn,
  deliveryId: string,
): Promise<Email[]> {
  const since = new Date(Date.now() - DAYS_BACK * DAY).toISOString();
  const query = new URLSearchParams({
    source: "api",
    creation_date__start: since.slice(0, 10),
    ordering: "-creation_date",
    excluded_fields: "body",
  });
  const found: Email[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const answer = await call(signIn, {
      method: "GET",
      path: `/emails?${query}&page=${page}`,
      timeoutMs: 15_000,
    });
    found.push(
      ...resultsOf<Email>(answer).filter(
        ({ metadata }) => metadata?.masthead_delivery === deliveryId,
      ),
    );
    if (!(answer.json as { next?: unknown }).next) break;
  }
  return found;
}

export const buttondownPublishAction = publishAction({
  auth: buttondownAuth,
  // Looking up 95, the cover 60, the draft 20, sending 60.
  timeoutSeconds: 280,
  async lookUp({ auth, input }): Promise<Found<Email>> {
    const emails = await emailsFor(auth.props, input.deliveryId);
    const started = emails.find(({ status }) => status !== "draft");
    if (!started) {
      const draft = emails.at(-1);
      return draft && { unfinished: draft };
    }
    // Only for the address, which it can do without.
    const newsletter = await newsletterOf(auth.props).catch(() => undefined);
    return { published: published(started, newsletter) };
  },
  async publish({ auth, input, unfinished }) {
    const signIn = auth.props;
    const subject = subjectOf(input);
    const cover = await coverForEmail(input.media, IMAGE);
    const newsletter = await newsletterOf(signIn);
    checkTestMode(newsletter);

    // A draft reaches nobody, and whatever is wrong with the email shows here.
    const saved = await call(signIn, {
      method: unfinished ? "PATCH" : "POST",
      path: unfinished
        ? `/emails/${encodeURIComponent(String(unfinished.id))}`
        : "/emails",
      json: {
        // An earlier draft keeps its status: another run may be sending it.
        ...(unfinished ? {} : { status: "draft" }),
        ...contentOf(input, subject, cover),
      },
    });
    const draft = (saved.json ?? {}) as Email;
    if (typeof draft.id !== "string" || draft.id === "") {
      throw new Unclear("Buttondown's answer can't be read. Nothing was sent.");
    }
    // Another run was faster.
    if (draft.status !== "draft") return published(draft, newsletter);

    // The one request that sends the email.
    const answer = await call(signIn, {
      method: "PATCH",
      path: `/emails/${encodeURIComponent(draft.id)}`,
      headers: {
        // Buttondown runs a request with the same key only once.
        "X-Idempotency-Key": input.deliveryId,
        // Creating an email that goes out at once needs this for the first one
        // of each key, and changing a draft doesn't:
        // https://buttondown.com/blog/2026-03-07-safer-email-api-defaults
        // It is sent anyway, so that no email fails when it is due. People
        // confirmed this email when they approved it.
        "X-Buttondown-Live-Dangerously": "true",
      },
      json: { status: "about_to_send" },
      timeoutMs: 60_000,
    });

    return afterPosting(() =>
      // Without a status of its own the answer says nothing.
      published(
        { ...draft, status: undefined, ...((answer.json ?? {}) as Email) },
        newsletter,
      ),
    );
  },
});

import {
  IMAGE,
  SUBJECT_LENGTH,
} from "../../../../integrations/buttondown/limits.js";
import { placeholdersIn } from "../../../../integrations/buttondown/title.js";
import type { PublishInput } from "../../../../integrations/types.js";
import {
  imageInMarkdown,
  inboxOf,
  markdownForEmail,
} from "../../../../lib/sent/buttondown.js";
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

interface Email {
  id?: unknown;
  status?: string;
  absolute_url?: unknown;
  metadata?: Record<string, unknown>;
  /** Which subscribers get it. */
  filters?: { filters?: unknown[]; groups?: unknown[] };
  /** Whom it is for and whether the archive shows it, in one word. */
  email_type?: string;
}

/** https://docs.buttondown.com/api-emails-introduction, "Statuses" */
const GOES_OUT = [
  "about_to_send",
  "in_flight",
  "throttled",
  "sent",
  "resending",
];

/** Whether everybody can read the newsletter's archive. */
const isPublic = ({ archive_visibility: archive = "enabled" }: Newsletter) =>
  archive === "enabled";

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
      `Buttondown has this email, but it isn't clear what became of it. ${LOOK}`,
    );
  }
  const isShown = newsletter !== undefined && isPublic(newsletter);
  return { id: String(id), url: isShown ? httpsUrl(absolute_url) : null };
}

const LOOK = "Look in Buttondown under Emails whether readers got it.";

/**
 * Stops an email that wouldn't go to all subscribers. Masthead sets no type, and
 * then it is "public", or "private" in a newsletter without a public archive.
 */
function checkAudience(
  { filters, email_type = "" }: Email,
  newsletter: Newsletter,
  isNew: boolean,
): void {
  const isUnfiltered = filters
    ? !filters.filters?.length && !filters.groups?.length
    : isNew;
  const types = isPublic(newsletter) ? ["public"] : ["public", "private"];
  // Nobody can have changed the type of a new one.
  if (isUnfiltered && (isNew || types.includes(email_type))) return;
  throw new Unclear(
    `The draft of this email would not go to all subscribers as Masthead made it: somebody changed it since. This try sent nothing. ${LOOK} If they didn't, delete the draft there and try again.`,
  );
}

/** The subject, or a refusal if it can't be sent as it is. */
function subjectOf({ title }: PublishInput): string {
  const { subject } = inboxOf({ title, excerpt: "" });
  if (subject.length > SUBJECT_LENGTH) {
    throw new PostRefused(
      `The title has ${subject.length} characters, and Buttondown takes ${SUBJECT_LENGTH}. Nothing was sent. Shorten the title.`,
    );
  }
  if (placeholdersIn(subject).length > 0) {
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
    description: inboxOf(input).preview,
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
  // Looking up 95, the cover 60, the newsletter 20, the draft 20, sending 60,
  // looking again 15.
  timeoutSeconds: 300,
  async lookUp({ auth, input }): Promise<Found<Email>> {
    const emails = await emailsFor(auth.props, input.deliveryId);
    const started = emails.find(({ status }) => status !== "draft");
    if (!started) {
      if (emails.length > 1) {
        throw new Unclear(
          `Buttondown has more than one draft of this email. This try sent nothing. ${LOOK} If they didn't, delete these drafts there and try again.`,
        );
      }
      return emails[0] && { unfinished: emails[0] };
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

    if (unfinished) checkAudience(unfinished, newsletter, false);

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
    checkAudience(draft, newsletter, !unfinished);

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

    return afterPosting(async () => {
      const said = (answer.json ?? {}) as Email;
      const id = typeof said.id === "string" ? said.id : draft.id;
      // For a key it knows, Buttondown repeats its old answer, whatever has
      // become of the email since. So only a look tells, except for an email
      // that was made just now.
      const isFirst = !unfinished && id === draft.id;
      const now = await call(signIn, {
        method: "GET",
        path: `/emails/${encodeURIComponent(id as string)}`,
        timeoutMs: 15_000,
      }).catch((error: unknown) => {
        if (isFirst) return undefined;
        throw error;
      });
      return published(
        {
          ...draft,
          status: undefined,
          ...(isFirst ? said : { id }),
          ...(now?.json as Email | null | undefined),
        },
        newsletter,
      );
    });
  },
});

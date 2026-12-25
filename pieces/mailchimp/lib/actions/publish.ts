import {
  IMAGE,
  PREVIEW_LENGTH,
  SUBJECT_LENGTH,
} from "../../../../integrations/mailchimp/limits.js";
import type { PublishInput } from "../../../../integrations/types.js";
import { fit } from "../../../../lib/text.js";
import {
  afterPosting,
  isCertain,
  type PieceError,
  PostRefused,
  Unclear,
} from "../../../shared/errors.js";
import { type Answer, httpsUrl } from "../../../shared/http.js";
import { coverForEmail } from "../../../shared/media.js";
import { type Found, publishAction } from "../../../shared/publish.js";
import {
  call,
  entriesOf,
  type MailchimpSignIn,
  readersOf,
  type Segment,
  segmentOf,
} from "../api.js";
import { mailchimpAuth } from "../auth.js";
import { emailOf, withoutMergeTags } from "../email.js";

const shorten = (text: string, max: number) =>
  fit(text.replace(/\s+/g, " ").trim(), max, ({ length }) => length);

/** How Mailchimp calls a campaign that nobody has sent yet. */
const DRAFT = "save";

interface Campaign {
  id?: unknown;
  status?: string;
  create_time?: string;
  send_time?: string;
  archive_url?: string;
  long_archive_url?: string;
  settings?: { title?: string };
  recipients?: Recipients;
}

/** https://mailchimp.com/developer/marketing/api/campaigns/get */
interface Recipients {
  list_id?: string;
  segment_opts?: {
    saved_segment_id?: number | string;
    prebuilt_segment_id?: string;
    match?: string;
    conditions?: Record<string, unknown>[];
  };
  segments?: { targets?: { id?: string }[]; excluded?: unknown[] };
}

/** Whom the email is for: an audience, or one tag or segment of it. */
type Wanted = Pick<
  Awaited<ReturnType<typeof readersOf>>,
  "audienceId" | "segmentId"
>;

/** The campaign's page in the archive. The short address may not be https. */
const pageOf = (campaign: Campaign): string | null =>
  httpsUrl(campaign.long_archive_url) ?? httpsUrl(campaign.archive_url);

/** The same as Mailchimp has it now, or null if it can't be read. */
async function pageNow(signIn: MailchimpSignIn, id: string) {
  const answer = await call(signIn, {
    method: "GET",
    path: `/campaigns/${encodeURIComponent(id)}?fields=archive_url,long_archive_url`,
    timeoutMs: 10_000,
  }).catch(() => undefined);
  return pageOf(answer?.json ?? {});
}

const LOOK = "Look in Mailchimp under Campaigns whether readers got it.";

/**
 * By this end of its title a campaign is recognized. Mailchimp may write the
 * words before it in another way.
 */
const markOf = ({ deliveryId }: PublishInput) => ` (${deliveryId})`;

/**
 * The campaigns whose title has the mark in it, the oldest first. It stands
 * elsewhere than at the end if somebody renamed or duplicated a campaign.
 */
async function campaignsFor(
  signIn: MailchimpSignIn,
  input: PublishInput,
): Promise<Campaign[]> {
  // Nothing more, or the answer for a large account would be too long.
  const names = ["id", "status", "create_time", "send_time", "settings.title"];
  const fields = names.map((name) => `campaigns.${name}`);
  const answer = await call(signIn, {
    method: "GET",
    path: `/campaigns?count=1000&sort_field=create_time&sort_dir=DESC&fields=${fields.join()}`,
    timeoutMs: 30_000,
  });
  return entriesOf<Campaign>(answer, "campaigns")
    .filter(({ settings }) => settings?.title?.includes(markOf(input).trim()))
    .sort(byAge);
}

/** The oldest first. Two of the same second are in the same order every time. */
function byAge(a: Campaign, b: Campaign): number {
  const keyOf = ({ create_time = "", id }: Campaign) =>
    `${create_time} ${String(id)}`;
  return keyOf(a) < keyOf(b) ? -1 : 1;
}

/** Whether Mailchimp still has the campaign as a draft, for certain. */
async function isDraft(signIn: MailchimpSignIn, path: string) {
  const answer = await call(signIn, {
    method: "GET",
    path: `${path}?fields=status`,
    timeoutMs: 10_000,
  }).catch(() => undefined);
  return (answer?.json as Campaign | null | undefined)?.status === DRAFT;
}

/**
 * The error of a step that failed. It may only say "refused" while the campaign
 * is a draft: another run could have sent it.
 */
function ifNotSent(error: unknown, draft: boolean): unknown {
  if (draft || !isCertain(error)) return error;
  const { message, said } = error as PieceError;
  return new Unclear(`This email may have been sent. ${LOOK} ${message}`, said);
}

/** Conditions as text, whatever order they and their fields are in. */
const asText = (conditions: Record<string, unknown>[] = []) =>
  conditions
    .map((condition) =>
      JSON.stringify(condition, (_, value: unknown) =>
        typeof value === "object" && value !== null && !Array.isArray(value)
          ? Object.fromEntries(
              Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)),
            )
          : value,
      ),
    )
    .sort()
    .join();

/**
 * Whether the conditions of a draft are only those by which Mailchimp describes
 * the wanted tag or segment. For a segment they must be all of its own, since
 * fewer can mean more people.
 */
function areItsOwn(
  { match, conditions = [] }: NonNullable<Recipients["segment_opts"]>,
  { id, type, options }: Segment,
): boolean {
  if (type === "static") {
    const [{ field, op, value }] = conditions;
    return (
      conditions.length === 1 &&
      field === "static_segment" &&
      op === "static_is" &&
      String(value) === String(id)
    );
  }
  return (
    match === options?.match &&
    asText(conditions) === asText(options?.conditions)
  );
}

/**
 * Whether the campaign goes to exactly these people: no exclusion, no second
 * target, and no conditions but those of the wanted tag or segment. That one is
 * `itself`, or "new" for a campaign that nobody can have changed yet.
 */
function goesTo(
  recipients: Recipients | undefined,
  { audienceId, segmentId }: Wanted,
  itself: Segment | "new" | undefined,
): boolean {
  const { list_id, segment_opts = {}, segments } = recipients ?? {};
  const targets = segments?.targets?.map(({ id }) => String(id));
  const wanted = segmentId === undefined ? [] : [String(segmentId)];
  const hasOnlyItsOwn =
    !segment_opts.conditions?.length ||
    (wanted.length > 0 &&
      (itself === "new" ||
        (itself !== undefined &&
          targets !== undefined &&
          areItsOwn(segment_opts, itself))));
  return (
    list_id === audienceId &&
    String(segment_opts.saved_segment_id || "") === wanted.join() &&
    !segment_opts.prebuilt_segment_id &&
    (targets === undefined || targets.join() === wanted.join()) &&
    !segments?.excluded?.length &&
    hasOnlyItsOwn
  );
}

const changedByHand = () =>
  new Unclear(
    `The draft of this email goes to other people than this connection does: somebody changed one of them since the last try. This try sent nothing. ${LOOK} If they didn't, delete the draft there and try again.`,
  );

/** https://mailchimp.com/developer/marketing/api/campaigns/list-send-checklist */
function checkList({ json }: Answer) {
  const { is_ready, items = [] } = (json ?? {}) as {
    is_ready?: boolean;
    items?: { type?: string; heading?: string; details?: string }[];
  };
  const errors = items.filter(({ type }) => type === "error");
  if (is_ready === true && errors.length === 0) return;
  throw new PostRefused(
    "Mailchimp's checklist says that this email can't go out. Nothing was sent.",
    errors
      .map(({ heading, details }) =>
        [heading, details].filter(Boolean).join(": "),
      )
      .join(" "),
  );
}

function subjectOf({ title }: PublishInput): string {
  const subject = title.replace(/\s+/g, " ").trim();
  if (subject.length > SUBJECT_LENGTH) {
    throw new PostRefused(
      `The title has ${subject.length} characters, and a subject may have ${SUBJECT_LENGTH}. Nothing was sent. Shorten the title.`,
    );
  }
  return subject;
}

export const mailchimpPublishAction = publishAction({
  auth: mailchimpAuth,
  // Looking up 80, the cover 60, whom a draft is for 40, making the campaign 90,
  // sending 60, after a failure or for the page 30.
  timeoutSeconds: 390,
  async lookUp({ auth, input }): Promise<Found<Campaign>> {
    const all = await campaignsFor(auth.props, input);
    const ours = all.filter(({ settings }) =>
      settings?.title?.endsWith(markOf(input)),
    );
    const started = ours.find(({ status }) => status !== DRAFT);
    if (!started) {
      if (all.length === 0) return undefined;
      if (all.length === 1 && ours.length === 1) {
        return { unfinished: ours[0] };
      }
      throw new Unclear(
        `Mailchimp has more than one campaign for this email, or one that somebody renamed. This try sent nothing. ${LOOK} If they didn't, delete these campaigns there and try again.`,
      );
    }
    const { status = "", send_time } = started;
    const isSent =
      ["sent", "sending"].includes(status) ||
      // A draft can perhaps be put away as well.
      (status === "archived" && Boolean(send_time));
    if (!isSent) {
      throw new Unclear(
        `This email was started before and then changed in Mailchimp. ${LOOK}`,
      );
    }
    const id = String(started.id);
    return { published: { id, url: await pageNow(auth.props, id) } };
  },
  async publish({ auth, input, unfinished }) {
    const signIn = auth.props;
    const subject = subjectOf(input);
    const cover = await coverForEmail(input.media, IMAGE);
    const wanted = await readersOf(signIn);
    let itself: Segment | "new" | undefined = "new";
    if (unfinished) {
      const { json } = await call(signIn, {
        method: "GET",
        path: `/campaigns/${encodeURIComponent(String(unfinished.id))}?fields=recipients`,
      });
      itself = await segmentOf(signIn, wanted);
      const { recipients } = (json ?? {}) as Campaign;
      if (!goesTo(recipients, wanted, itself)) throw changedByHand();
    }

    const settings = {
      title: `${shorten(subject, 60)}${markOf(input)}`,
      subject_line: withoutMergeTags(subject),
      preview_text: withoutMergeTags(shorten(input.excerpt, PREVIEW_LENGTH)),
      from_name: signIn.fromName.trim(),
      reply_to: signIn.fromEmail.trim(),
      auto_footer: true,
      inline_css: true,
    };
    // Mailchimp may still be working on a request of the earlier run. It sends
    // each campaign once, so that one is used again and none is made beside it.
    const saved = await call(
      signIn,
      unfinished
        ? {
            method: "PATCH",
            path: `/campaigns/${encodeURIComponent(String(unfinished.id))}`,
            json: { settings },
          }
        : {
            method: "POST",
            path: "/campaigns",
            json: {
              type: "regular",
              recipients: {
                list_id: wanted.audienceId,
                ...(wanted.segmentId !== undefined && {
                  segment_opts: { saved_segment_id: wanted.segmentId },
                }),
              },
              settings,
            },
          },
    );
    const campaign = (saved.json ?? {}) as Campaign;
    const { id } = campaign;
    if (typeof id !== "string" || id === "") {
      throw new Unclear("Mailchimp's answer can't be read. Nothing was sent.");
    }
    const path = `/campaigns/${encodeURIComponent(id)}`;
    try {
      if (!goesTo(campaign.recipients, wanted, itself)) {
        if (unfinished) throw changedByHand();
        throw new PostRefused(
          "Mailchimp didn't take over the audience or segment, so other people would have got the email. Nothing was sent. Check the audience and the segment in the connection.",
        );
      }
      if (!campaign.settings?.title?.endsWith(markOf(input))) {
        throw new PostRefused(
          "Mailchimp changed the end of the campaign's name, by which Masthead recognizes an email that was sent already. Nothing was sent.",
        );
      }
      if (!unfinished) {
        // Two runs at the same time both found nothing. The older one goes on.
        const others = await afterPosting(() => campaignsFor(signIn, input));
        const own = others.find((other) => other.id === id) ?? campaign;
        const isFirst = others.every(
          (other) =>
            other === own ||
            (other.status === DRAFT &&
              own.create_time !== undefined &&
              byAge(own, other) < 0),
        );
        if (!isFirst) {
          throw new Unclear(
            `Another run is sending this email at the same time. ${LOOK}`,
          );
        }
      }
      await call(signIn, {
        method: "PUT",
        path: `${path}/content`,
        json: emailOf(input, cover),
      });
      checkList(
        await call(signIn, { method: "GET", path: `${path}/send-checklist` }),
      );
    } catch (error) {
      // One of an earlier run stays, and no failure about it says "refused".
      if (unfinished) throw error;
      const draft = await isDraft(signIn, path);
      if (draft) {
        // If it stays behind, it reaches nobody.
        await call(signIn, { method: "DELETE", path }).catch(() => {});
      }
      throw ifNotSent(error, draft);
    }

    try {
      // The one request that sends the email. From here on the campaign is
      // never deleted: it is what a repeated run recognizes.
      await call(signIn, {
        method: "POST",
        path: `${path}/actions/send`,
        timeoutMs: 60_000,
      });
    } catch (error) {
      if (!isCertain(error)) throw error;
      throw ifNotSent(error, await isDraft(signIn, path));
    }

    return afterPosting(async () => {
      // The page's address can change with the sending.
      const page = await pageNow(signIn, id);
      return { id, url: page ?? pageOf(campaign) };
    });
  },
});

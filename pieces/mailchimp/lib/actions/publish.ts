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
import { call, entriesOf, type MailchimpSignIn, readersOf } from "../api.js";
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
  recipients?: {
    list_id?: string;
    segment_opts?: { saved_segment_id?: number | string };
  };
}

/** The campaign's page in the archive. The short address may not be https. */
const pageOf = (campaign: Campaign): string | null =>
  httpsUrl(campaign.long_archive_url) ?? httpsUrl(campaign.archive_url);

const LOOK = "Look in Mailchimp under Campaigns whether readers got it.";

/**
 * By this end of its title a campaign is recognized. Mailchimp may write the
 * words before it in another way.
 */
const markOf = ({ deliveryId }: PublishInput) => ` (${deliveryId})`;

/** The campaigns for this delivery, the oldest first. */
async function campaignsFor(
  signIn: MailchimpSignIn,
  input: PublishInput,
): Promise<Campaign[]> {
  const fields = [
    ...["id", "status", "create_time", "send_time", "settings.title"],
    ...["archive_url", "long_archive_url"],
  ].map((name) => `campaigns.${name}`);
  const answer = await call(signIn, {
    method: "GET",
    path: `/campaigns?count=1000&sort_field=create_time&sort_dir=DESC&fields=${fields.join()}`,
    timeoutMs: 30_000,
  });
  return entriesOf<Campaign>(answer, "campaigns")
    .filter(({ settings }) => settings?.title?.endsWith(markOf(input)))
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

/** Whether the new campaign is what was asked for, and may go out. */
function checkCampaign(
  { settings, recipients }: Campaign,
  wanted: {
    mark: string;
    audienceId: string | number;
    segmentId?: string | number;
  },
) {
  const segment = recipients?.segment_opts?.saved_segment_id;
  if (
    recipients?.list_id !== wanted.audienceId ||
    String(segment || "") !== String(wanted.segmentId ?? "")
  ) {
    throw new PostRefused(
      "Mailchimp didn't take over the audience or segment, so other people would have got the email. Nothing was sent. Check the audience and the segment in the connection.",
    );
  }
  if (!settings?.title?.endsWith(wanted.mark)) {
    throw new PostRefused(
      "Mailchimp changed the end of the campaign's name, by which Masthead recognizes an email that was sent already. Nothing was sent.",
    );
  }
}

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
  // Looking up 70, the cover 60, making the campaign 90, sending 60, after a
  // failure or for the page 30.
  timeoutSeconds: 360,
  async lookUp({ auth, input }): Promise<Found<Campaign>> {
    const ours = await campaignsFor(auth.props, input);
    const started = ours.find(({ status }) => status !== DRAFT);
    if (!started) return ours[0] && { unfinished: ours[0] };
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
    return { published: { id: String(started.id), url: pageOf(started) } };
  },
  async publish({ auth, input, unfinished }) {
    const signIn = auth.props;
    const subject = subjectOf(input);
    const cover = await coverForEmail(input.media, IMAGE);
    const { audienceId, segmentId } = await readersOf(signIn);
    const mark = markOf(input);

    const settings = {
      recipients: {
        list_id: audienceId,
        ...(segmentId !== undefined && {
          segment_opts: { saved_segment_id: segmentId },
        }),
      },
      settings: {
        title: `${shorten(subject, 60)}${mark}`,
        subject_line: withoutMergeTags(subject),
        preview_text: withoutMergeTags(shorten(input.excerpt, PREVIEW_LENGTH)),
        from_name: signIn.fromName.trim(),
        reply_to: signIn.fromEmail.trim(),
        auto_footer: true,
        inline_css: true,
      },
    };
    // Mailchimp may still be working on a request of the earlier run. It sends
    // each campaign once, so that one is used again and none is made beside it.
    const saved = await call(
      signIn,
      unfinished
        ? {
            method: "PATCH",
            path: `/campaigns/${encodeURIComponent(String(unfinished.id))}`,
            json: settings,
          }
        : {
            method: "POST",
            path: "/campaigns",
            json: { type: "regular", ...settings },
          },
    );
    const campaign = (saved.json ?? {}) as Campaign;
    const { id } = campaign;
    if (typeof id !== "string" || id === "") {
      throw new Unclear("Mailchimp's answer can't be read. Nothing was sent.");
    }
    const path = `/campaigns/${encodeURIComponent(id)}`;
    try {
      checkCampaign(campaign, { mark, audienceId, segmentId });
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
      const sent = await call(signIn, {
        method: "GET",
        path: `${path}?fields=id,archive_url,long_archive_url`,
        timeoutMs: 10_000,
      }).catch(() => undefined);
      const page = pageOf(sent?.json ?? {});
      return { id, url: page ?? pageOf(campaign) };
    });
  },
});

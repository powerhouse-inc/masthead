import {
  IMAGE,
  PREVIEW_LENGTH,
  SUBJECT_LENGTH,
} from "../../../../integrations/mailchimp/limits.js";
import { fit } from "../../../../lib/text.js";
import { afterPosting, PostRefused, Unclear } from "../../../shared/errors.js";
import { type Answer, httpsUrl } from "../../../shared/http.js";
import { coverForEmail } from "../../../shared/media.js";
import { type Published, publishAction } from "../../../shared/publish.js";
import { call, entriesOf, type MailchimpSignIn, readersOf } from "../api.js";
import { mailchimpAuth } from "../auth.js";
import { emailOf, withoutMergeTags } from "../email.js";

const shorten = (text: string, max: number) =>
  fit(text.replace(/\s+/g, " ").trim(), max, ({ length }) => length);

/** How Mailchimp calls a campaign that nobody has sent yet. */
const DRAFT = "save";
const GOES_OUT = ["sent", "sending", "archived"];

interface Campaign {
  id?: unknown;
  status?: string;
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

/**
 * The campaign that an earlier run made for the same delivery, if there is one.
 * A campaign's title ends with the delivery id.
 */
async function madeBefore(
  signIn: MailchimpSignIn,
  mark: string,
): Promise<Campaign | undefined> {
  const fields = ["id", "status", "archive_url", "long_archive_url"]
    .map((name) => `campaigns.${name}`)
    .join();
  const answer = await call(signIn, {
    method: "GET",
    path: `/campaigns?count=1000&sort_field=create_time&sort_dir=DESC&fields=${fields},campaigns.settings.title`,
    timeoutMs: 30_000,
  });
  const ours = entriesOf<Campaign>(answer, "campaigns").filter(({ settings }) =>
    settings?.title?.endsWith(mark),
  );
  return ours.find(({ status }) => status !== DRAFT) ?? ours.at(0);
}

/** Whether the new campaign is what was asked for, and may go out. */
function checkCampaign(
  campaign: Campaign,
  wanted: {
    title: string;
    audienceId: string | number;
    segmentId?: string | number;
  },
) {
  const { settings, recipients } = campaign;
  const segment = recipients?.segment_opts?.saved_segment_id;
  if (
    recipients?.list_id !== wanted.audienceId ||
    String(segment || "") !== String(wanted.segmentId ?? "")
  ) {
    throw new PostRefused(
      "Mailchimp didn't take over the audience or segment, so other people would have got the email. Nothing was sent. Check the audience and the segment in the connection.",
    );
  }
  if (settings?.title !== wanted.title) {
    throw new PostRefused(
      "Mailchimp changed the campaign's name, by which Masthead recognizes an email that was sent already. Nothing was sent.",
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

export const mailchimpPublishAction = publishAction({
  auth: mailchimpAuth,
  // The cover 60, looking up 70, preparing 80, sending 60, its page 10.
  timeoutSeconds: 330,
  async publish({ auth, input }) {
    const signIn = auth.props;
    const subject = input.title.replace(/\s+/g, " ").trim();
    if (subject.length > SUBJECT_LENGTH) {
      throw new PostRefused(
        `The title has ${subject.length} characters, and a subject may have ${SUBJECT_LENGTH}. Nothing was sent. Shorten the title.`,
      );
    }
    const cover = await coverForEmail(input.media, IMAGE);
    const { audienceId, segmentId } = await readersOf(signIn);

    const mark = ` (${input.deliveryId})`;
    const before = await madeBefore(signIn, mark);
    if (before && before.status !== DRAFT) {
      if (GOES_OUT.includes(String(before.status))) {
        return { id: String(before.id), url: pageOf(before) };
      }
      throw new Unclear(
        "This email was started before and then changed in Mailchimp. Look there whether readers got it.",
      );
    }

    const title = `${shorten(subject, 60)}${mark}`;
    const settings = {
      recipients: {
        list_id: audienceId,
        ...(segmentId !== undefined && {
          segment_opts: { saved_segment_id: segmentId },
        }),
      },
      settings: {
        title,
        subject_line: withoutMergeTags(subject),
        preview_text: withoutMergeTags(shorten(input.excerpt, PREVIEW_LENGTH)),
        from_name: signIn.fromName.trim(),
        reply_to: signIn.fromEmail.trim(),
        auto_footer: true,
        inline_css: true,
      },
    };

    /** Prepares the campaign, checks it and sends it. */
    const send = async (): Promise<Published> => {
      const saved = await call(
        signIn,
        before
          ? {
              method: "PATCH",
              path: `/campaigns/${encodeURIComponent(String(before.id))}`,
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
        throw new Unclear(
          "Mailchimp's answer can't be read. Nothing was sent.",
        );
      }
      const path = `/campaigns/${encodeURIComponent(id)}`;
      try {
        checkCampaign(campaign, { title, audienceId, segmentId });
        await call(signIn, {
          method: "PUT",
          path: `${path}/content`,
          json: emailOf(input, cover),
        });
        checkList(
          await call(signIn, { method: "GET", path: `${path}/send-checklist` }),
        );
      } catch (error) {
        // A draft that stays behind reaches nobody, so a failure is no matter.
        // One of an earlier run stays: it may be going out right now.
        if (!before) {
          await call(signIn, { method: "DELETE", path }).catch(() => {});
        }
        throw error;
      }

      // The one request that sends the email. From here on the campaign is
      // never deleted: it is what a repeated run recognizes.
      await call(signIn, {
        method: "POST",
        path: `${path}/actions/send`,
        timeoutMs: 60_000,
      });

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
    };

    // Mailchimp may still be working on a request of the earlier run. It sends
    // each campaign once, so that one is used again and none is made beside it.
    return before
      ? afterPosting(
          send,
          "An earlier try may have sent this email already. Look in Mailchimp under Campaigns before you send it again. This try failed:",
        )
      : send();
  },
});

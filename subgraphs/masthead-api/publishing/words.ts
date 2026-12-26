/** What people are told of a post that can't go on, and what to do about it. */
import { moduleById } from "../../../integrations/registry.js";
import type { Row } from "./ledger.js";
import type { PublicationState } from "./step.js";

export const FOREIGN =
  "This post isn't in its publication any more as Masthead has made it, so it isn't published. Copy its text into a new post.";
export const OPEN =
  "Others than Masthead can change this publication at the moment, so nothing is published. Open its drive in Masthead: it says why, and what to do. The post then goes out by itself, up to two hours late.";
export const LOST_NOTES =
  "Masthead has lost its notes about this post, for example because an old backup was restored. It may have gone out. Look there before you send it again.";
export const LOST_COPY =
  "Masthead has lost its sealed copy of this text, so it sends nothing. Leave this place out, and copy the text into a new post.";
export const NO_ANSWER_TEXT =
  "For an hour, the workflow engine hasn't been able to say what became of this post. Look at the channel before you send it again.";
export const ENGINE_SILENT =
  "The workflow engine doesn't answer, so nothing goes out to channels. Whoever runs the Switchboard finds the reason in its log, and should restart it.";
export const LONG_ON_ITS_WAY =
  "This has been on its way for more than an hour. Other posts to this channel may be ahead of it. If it stays like this, ask whoever runs the Switchboard to look at its log and restart it: Masthead then finds out what became of the post.";
export const ANOTHER_TEXT =
  "Change the text of this place, and have it reviewed, or leave the place out.";
export const NOTHING_POSTED = "Nothing was posted.";
export const NO_LINK_COMES =
  "The main post has no link that could be put in place of {link}. Leave this place out.";
export const NOT_PUBLIC =
  "This Switchboard has no public https address, so nobody can load the images. Whoever runs it has to set PUBLIC_URL.";
export const NOT_APPROVED_NOW =
  "The change to this place isn't approved any more by today's rules and members. Change it again, and have it reviewed.";

/** Why the channel can't be used right now. */
export function troubleOf(
  { channels }: PublicationState,
  channelId: string,
): string | undefined {
  const channel = channels.find(({ id }) => id === channelId);
  if (!channel || !moduleById(channel.moduleId)) {
    return "This channel doesn't exist any more. Leave this place out.";
  }
  const what = `${channel.name} is`;
  if (!channel.enabled) {
    return `${what} switched off. ${NOTHING_POSTED} Switch it on in the settings and send it again, or leave it out.`;
  }
  if (channel.connectionState !== "CONNECTED") {
    return `${what} not connected. ${NOTHING_POSTED} Connect it in the settings and send it again, or leave it out.`;
  }
  return undefined;
}

export const nameOf = ({ channels }: PublicationState, channelId: string) =>
  channels.find(({ id }) => id === channelId)?.name ?? "The channel";

/** When the last try was, and as whom, for somebody who looks for it. */
export function whereToLook({ timezone }: PublicationState, row: Row): string {
  const time = new Date(row.handed_at ?? row.claimed_at ?? row.known_at ?? 0);
  if (time.getTime() === 0) return "";
  const when = time.toLocaleString("en-GB", {
    ...{ day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" },
    timeZone: timezone ?? "UTC",
  });
  return `It was tried on ${when}${row.account ? `, as ${row.account}` : ""}.`;
}

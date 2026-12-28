/** What people are told of a post that can't go on, and what to do about it. */
import { moduleById } from "../../../integrations/registry.js";
import type { Row } from "./ledger.js";
import type { Known } from "./results.js";
import type { PublicationState } from "./step.js";

export const FOREIGN =
  "This post isn't in its publication any more as Masthead has made it, so it isn't published. Copy its text into a new post.";
export const OPEN =
  "Others than Masthead can change this publication at the moment, so nothing is published. Open its drive in Masthead: it says why, and what to do. The post then goes out by itself, up to two hours late.";
export const LOST_FOR_NOW =
  "The Switchboard can't find this post at the moment, and doesn't say that it was deleted, so nothing of it goes out. It goes on once the post is found, up to two hours late. If this lasts, ask whoever runs the Switchboard to look into its log.";
export const NO_PUBLICATION =
  "The Switchboard can't find this post's publication at the moment, so nothing goes out. The post goes on once it is found, up to two hours late. If this lasts, ask whoever runs the Switchboard to look into its log.";
export const MOVING_BACK =
  "A change of the slots broke off, and Masthead hasn't given this post its old time back yet. It doesn't go out by the time that it has now. Masthead tries again all the time. If that takes long, ask whoever runs the Switchboard to look into its log.";
export const LOST_NOTES =
  "Masthead has lost its notes about this post, for example because an old backup was restored. It may have gone out. Look there before you send it again.";
export const LOST_COPY =
  "Masthead has lost its sealed copy of this text, so it sends nothing. Leave this place out, and copy the text into a new post.";
export const OTHER_COPY =
  "Masthead's sealed copy of this text isn't the one that was approved, so it sends nothing. Leave this place out, and copy the text into a new post.";
export const NO_ANSWER_TEXT =
  "For an hour, the workflow engine hasn't been able to say what became of this post. Look at the channel before you send it again.";
export const ENGINE_SILENT =
  "The workflow engine doesn't answer, so nothing goes out to channels. Whoever runs the Switchboard finds the reason in its log, and should restart it.";
export const BLOG_LATE =
  "Masthead hasn't got this article onto the blog in time, and doesn't go on with that by itself more than two hours later. It may be there already: look at the blog. Then send it again, or leave it out.";
export const BLOG_SILENT =
  "For an hour, the blog hasn't been able to say whether this article is there. Whoever runs the Switchboard finds the reason in its log. Send it again, or leave it out.";
/** After "Nothing was sent." or before it. */
export const NOT_READY =
  "Masthead couldn't get this ready for its channel. Whoever runs the Switchboard finds the reason in its log.";
export const NOT_HANDED_OVER =
  "For an hour, Masthead couldn't hand this over to its channel. Nothing was posted. Send it again, or leave it out. If it fails once more, whoever runs the Switchboard finds the reason in its log.";
export const longInLine = (isUnsure: boolean) =>
  `This has waited for more than an hour, because other posts to this channel are ahead of it. ${isUnsure ? "This try hasn't begun yet, but an earlier one may have gone out." : "Nothing was posted yet."} If it doesn't go out within two hours of its time, Masthead asks you what to do.`;
export const LOOKED_TOO_EARLY =
  "The first try was still on its way when somebody looked at this. It is over now, and may have arrived meanwhile. Look at the channel once more before you send it again.";
/** For a repeat that nobody has asked for. */
export const LOOK_FIRST =
  "An earlier try may have gone out, as nobody can say what became of it. Look at the channel before you send it again.";
export const NEVER_CAME_BACK =
  "For more than an hour, the channel hasn't said what became of this post. This channel gets no other post until that call ends or the Switchboard is restarted. So ask whoever runs the Switchboard to restart it, and look at the channel before you send the post again.";

/** Of a send in an earlier round, while nobody knows what became of it. */
export const EARLIER_UNSURE =
  "An earlier version of this post may be out here, as nobody can say what became of it. Look at the channel. If it is there, say so, or take it down there. If it isn't, send this again.";
/** The same once it is certain that it has arrived. */
export const EARLIER_OUT =
  "An earlier version of this post is out here, so this one hasn't been sent. Say that it is there, or leave this place out. To replace it, take the old one down at the channel first, and then send this again.";
/** The same of an article, which Masthead itself puts there and replaces. */
export const BLOG_EARLIER_UNSURE =
  "An earlier version of this article may be on the blog, as nobody can say what became of it. Look at the blog. To put this one there, send it again: it takes the earlier one's place. Otherwise leave it out.";
export const BLOG_EARLIER_OUT =
  "An earlier version of this article went onto the blog, so this one hasn't been put there. To put it there, send it again: it takes the earlier one's place. Otherwise leave it out.";
/** The same if somebody took it down, so that only a site of one's own can have it. */
export const BLOG_TAKEN_OFF =
  "An earlier version of this article was taken off the blog before it was certain that everybody could read it. If you have a site of your own, look whether it still shows it. To put this one there, send it again: it takes the earlier one's place. Otherwise leave it out.";
/** What stays with a post whose article was taken down before it counted as out. */
export const BLOG_LEFT_OUT =
  "The article was taken off the blog. If you have a site of your own, look whether it is gone there, too. When this post goes out again, Masthead asks you once before it puts the article on the blog.";
/**
 * Of a call that nobody waited for any more, once it is over, with a clear no if
 * it came to that. For the blog, Masthead itself has made the call.
 */
export const endedSince = (isBlog: boolean, answer?: string) => {
  const place = isBlog ? "blog" : "channel";
  const what = answer
    ? `and the answer is: ${answer} Masthead had given it up by then, and somebody may have looked too early.`
    : `but nobody can say whether the post has arrived. It may have come since you last looked.`;
  return `The call to the ${place} has ended now, ${what} Look at the ${place} once more before you send it again.`;
};
export const STILL_WAITING =
  "An earlier send of this post to this channel hasn't ended yet and can still arrive, so Masthead is still waiting for it. Nothing is sent again until it has ended, or whoever runs the Switchboard has restarted it. Then look at the channel, and decide.";

export const ANOTHER_TEXT =
  "Change the text of this place, and have it reviewed, or leave the place out.";
export const NOTHING_POSTED = "Nothing was posted.";
/** The end of "It wasn't sent, because". */
export const OTHERS_TOOK_LONG = "other posts to this channel took so long.";
/** The same, before what the last try has said. */
export const TRIED_IN_VAIN = "every try until then failed. The last one:";
export const UNREAD =
  "Masthead couldn't read the post's history in all that time.";
export const LINK_WAS_LATE = "the main post's link came too late for it.";
export const STOPPING =
  "The Switchboard stopped before this was sent. It goes out after the start, if that is within two hours of its time. Otherwise Masthead asks you first.";
export const NO_LINK_COMES =
  "The main post has no link that could be put in place of {link}. Leave this place out.";
export const FOREIGN_IMAGE =
  "The text would show an image from another server that nobody has approved. Nothing was posted. Change the text of this place, and have it reviewed, or leave the place out.";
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

/** What the last try says, of a place where an earlier one may be out. */
export const afterDoubt = (reason: string) =>
  `An earlier try may have gone out, and nobody knows. The last one says: ${reason}`;

/** Such as `5 January at 10:00`, by the publication's clocks. */
const whenIs = ({ timezone }: PublicationState, time: number) =>
  new Date(time).toLocaleString("en-GB", {
    ...{ day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" },
    timeZone: timezone ?? "UTC",
  });

/** When the last try was, and as whom, for somebody who looks for it. */
export function whereToLook(settings: PublicationState, row: Row): string {
  const time = row.handed_at ?? row.claimed_at ?? row.known_at;
  if (time === null) return "";
  const as = row.account ? `, as ${row.account}` : "";
  return `It was tried on ${whenIs(settings, Date.parse(time))}${as}.`;
}

export const isEarlierOut = ({ result }: Row) =>
  result !== null && (JSON.parse(result) as Known).kind === "earlier";

/** Of a place that is left out although nobody knows whether it arrived. */
export const mayBeOut = (settings: PublicationState, row: Row) =>
  isEarlierOut(row)
    ? `An earlier version of this post is out on ${nameOf(settings, row.channel_id)}. ${whereToLook(settings, row)} Look there before you publish the post again.`
    : `This may be out on ${nameOf(settings, row.channel_id)}, as nobody can say what became of it. ${whereToLook(settings, row)} Look there before you publish the post again.`;

/** What is too late to go out by itself, and since when. */
export const tooLate = (
  settings: PublicationState,
  due: number,
  why = "Masthead wasn't publishing at that time.",
) =>
  `This was due on ${whenIs(settings, due)}. It wasn't sent, because ${why} Send it now, or leave it out.`;

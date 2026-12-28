/** What a person can do, and how it can end. Part of the `Newsroom`. */
import type { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import type { Problem } from "../../../lib/compose.js";
import type { SeenPost } from "../../../lib/planned.js";
import type { Role } from "../../../lib/roles.js";
import type { AiActions } from "./ai-actions.js";
import type { ChannelCheck, ChannelUse, ConnectForm } from "./connecting.js";
import type {
  KnownPost,
  PublishingState,
  SavedSite,
  Site,
  SiteChoice,
} from "./known-places.js";
import type { PostDoc, PostState } from "./newsroom.js";

export type * from "./ai-actions.js";
export type * from "./connecting.js";
export type * from "./known-places.js";
export type { SeenPost } from "../../../lib/planned.js";

// ── answers ───────────────────────────────────────────────────────────────

/** Why something wasn't done. `message` is for people and says what to do. */
export type Refusal =
  /** Somebody else has changed the text meanwhile. Nothing was changed. */
  | { code: "CONFLICT"; message: string; newer: PostDoc }
  /** What still stands in the way of a review. */
  | { code: "PROBLEMS"; message: string; problems: readonly Problem[] }
  | {
      code: RefusalCode;
      message: string;
      /** The post that it is about, if that is another one. */
      postId?: string;
    };

export type RefusalCode =
  /** Not with this role, or not on somebody else's post. */
  | "FORBIDDEN"
  /** A rule of the document or the publication, such as approving one's own words. */
  | "REFUSED"
  /** Another post has this slot. */
  | "SLOT_TAKEN"
  /** What was typed can't be right, such as a link to another site. */
  | "INVALID"
  /**
   * Another publication had this address before, and old links to it would lead
   * here. Ask the person. If they want it all the same, the same call goes once
   * more, with `takeOver`.
   */
  | "USED_BEFORE"
  /** One of the two addresses of one's own website can't be right. */
  | "SITE_ADDRESS"
  | "REFRESH_URL"
  /** The person stopped it, such as an upload. */
  | "CANCELLED"
  /** This can't be the link of the published post. The message says why. */
  | "LINK"
  /**
   * The server can't open the link. A person has to, in a private window. If the
   * post is there, the same call goes once more, with `hasOpened`.
   */
  | "LINK_UNSURE"
  /** Other places wait for the link, so "it is there" needs it, too. */
  | "LINK_NEEDED"
  /** All that is left for this place is to leave it out. */
  | "ONLY_SKIP"
  /** Whoever runs the server has stopped publishing for now. */
  | "PUBLISHING_OFF"
  /**
   * Nothing was changed, and it may work in a moment: the server is busy, or the
   * rules have just changed. The Composer tries again by itself.
   */
  | "BUSY"
  | "SIGNED_OUT"
  | "OFFLINE"
  /** Nobody knows whether it was done. */
  | "FAILED"
  /**
   * No answer came to something that is paid for. The same call once more, with
   * the same `request`, ends in it, and costs nothing.
   */
  | "UNHEARD";

/**
 * A result, or why there is none. Actions never throw.
 *
 * `refusalOf` in `refusals.ts` turns names and codes into the words of a
 * refusal, but not of `CONFLICT` and `PROBLEMS`: it can't know the newer post or
 * the list, and would call them a failure. A newsroom answers with these two by
 * itself, before it asks `refusalOf`.
 */
export type Answer<T = void> =
  | { ok: true; value: T }
  | { ok: false; error: Refusal };

export type Answering<T = void> = Promise<Answer<T>>;

// ── what a person can do ──────────────────────────────────────────────────

type ActionInput<K extends keyof typeof Post.actions> = Parameters<
  (typeof Post.actions)[K]
>[0];
/** The input of an operation, without what the newsroom adds itself. */
type Typed<T> = Omit<T, "by" | "at" | "id" | "channelId">;
type SettingInput<K extends keyof typeof Publication.actions> = Parameters<
  (typeof Publication.actions)[K]
>[0];

export type DestinationChoice =
  ActionInput<"setDestinations">["destinations"][number];

/** One place, without a text or an image of its own. */
export type PlaceChoice = Pick<
  DestinationChoice,
  "channelId" | "role" | "delayMinutes"
>;

export interface NewPost {
  title: string;
  brief?: string;
  status: "IDEA" | "DRAFT";
  /** Texts and images of their own come later, with a signature. */
  destinations: readonly PlaceChoice[];
  /** Only editors may choose one. */
  slot?: SlotChoice;
  /**
   * 16 to 200 random characters that stand for this one post. Sent again with
   * the same ones, it ends in the post that is there already, as it is, and never
   * makes a second. Only its slot is asked for again if it has none. As with
   * every answer, the snapshot has to hold the post by then. Keep them with what
   * the person has chosen until the answer is there: `createOnce` in
   * `create-once.ts` does all of that.
   */
  origin?: string;
}

/** When a post goes out, and the slot that time comes from, if any. */
export interface SlotChoice {
  at: Date;
  slotId?: string;
}

/** The times of two posts as a person had them before them. Null for none. */
export interface SeenSlots {
  at: Date | null;
  otherAt: Date | null;
}

export interface CreatedPost {
  postId: string;
  /** The `contentRevision` that it started with, however often it was asked for. */
  madeOn: number;
  /** The time that it really has. */
  slot: SlotChoice | null;
  /** Why the post is there and has no slot, for example because it was taken. */
  withoutSlot: Refusal | null;
}

/** For a file on its way up. */
export interface UploadOptions {
  /** From 0 to 1. */
  onProgress?: (part: number) => void;
  /** Aborted, the upload ends in `CANCELLED`. */
  signal?: AbortSignal;
  /** How many reviews the post had when somebody sent the file. */
  seenReviews?: number;
}

/** What somebody had before them when they changed a post. */
export interface Seen {
  /** The text. */
  contentRevision: number;
  /** How many reviews there were, of whatever kind. */
  seenReviews: number;
}

/**
 * A place as somebody had it before them. What tells of a text or a review
 * doesn't tell of a place: taking one out, or another delay, changes neither.
 */
export interface SeenPlace {
  channelId: string;
  delayMinutes?: number;
  /** The `at` of its delivery, once there is one. */
  at?: string;
}

/** For whoever sets all places at once: `seenIn` in `revision.ts`. */
export interface SeenWithPlaces extends Seen {
  /** Every place that the post had then. */
  seenPlaces: readonly SeenPlace[];
}

/** Where a post was when somebody saw it: `stepSeen` in `revision.ts`. */
export interface SeenStep extends Seen {
  status: PostState["status"];
  /** The places with their delays. No revision tells of another delay. */
  seenPlaces?: readonly SeenPlace[];
}

/** The address of something that a person has published. */
export interface PostLink {
  url: string;
  /** Said by the person after a `LINK_UNSURE`: they have opened it. */
  hasOpened?: boolean;
}

/** What a change was applied to, and what came out: two `contentRevision`s. */
export interface Revised {
  madeOn: number;
  /** The same as `madeOn` if no approved words have changed. */
  contentRevision: number;
}

/**
 * `editPost`, `setDestinations`, `editDestination`, `removeDestination`,
 * `describeMedia` and `removeMedia` name the `contentRevision` they were made on
 * and end in the new one, for the next edit to name. If the text has changed
 * since, they end in `CONFLICT`, and no teaser disappears that a colleague has
 * just changed.
 * Anything else that happened to the post, such as a colleague's comment,
 * doesn't stop them: the newsroom sends them again by itself as long as the text
 * is the same.
 *
 * A change takes an approval back, and nobody may do that without knowing. So
 * whoever changes a post in review, or an approved one, names `seenReviews` as
 * well. If another review has come in since, it is a `CONFLICT`, too, and
 * nothing has happened, although the text is the same: `isReviewSince` in
 * `revision.ts` tells the two apart. Then the page asks first, if the post is
 * approved now. An upload names them because it takes its time.
 *
 * A brief is no part of that text. So `editBrief` names the brief that it was
 * made from, and ends in `CONFLICT` if there is another by now.
 *
 * `addMedia` and `setCover` name no text, and go through whatever others have
 * written meanwhile. So they end in `Revised`. Name the new revision
 * in your next edit only if `madeOn` is the one you had. Otherwise somebody else
 * has changed the text, and it is a conflict like any other. `revisionAfter` in
 * `revision.ts` decides that.
 *
 * Send the changes of one person one after another. A file that arrives while
 * an edit is on its way makes that edit a conflict with oneself, and so does an
 * answer that got lost. `afterConflict` in `revision.ts` tells which it is.
 */
export interface WritingActions {
  createPost(post: NewPost): Answering<CreatedPost>;
  editPost(
    postId: string,
    change: Typed<ActionInput<"editContent">>,
    on: number | Seen,
  ): Answering<number>;
  editBrief(postId: string, brief: string, was: string): Answering;
  /**
   * Each names a channel that exists, with a role that its module offers. What
   * is left out of a choice, such as its text, stays as it is.
   *
   * If one of the places in `seenPlaces` is gone by now, or has another delay,
   * it is a `CONFLICT`. Otherwise a place would come back that a colleague has
   * just taken out, without its text.
   */
  setDestinations(
    postId: string,
    destinations: readonly DestinationChoice[],
    on: SeenWithPlaces,
  ): Answering<number>;
  editDestination(
    postId: string,
    channelId: string,
    change: Typed<ActionInput<"editDestination">>,
    on: number | Seen,
  ): Answering<number>;
  removeDestination(
    postId: string,
    channelId: string,
    on: number | Seen,
  ): Answering<number>;
  /**
   * After a `CONFLICT` the page calls it again with the same `file`. The newsroom
   * keeps what has gone up for it, and repeats only the change of the post.
   */
  addMedia(
    postId: string,
    file: File,
    about: { alt: string; aiGenerated: boolean },
    options?: UploadOptions,
  ): Answering<Revised & { mediaId: string }>;
  describeMedia(
    postId: string,
    mediaId: string,
    alt: string,
    on: number | Seen,
  ): Answering<number>;
  removeMedia(
    postId: string,
    mediaId: string,
    on: number | Seen,
  ): Answering<number>;
  setCover(
    postId: string,
    mediaId: string | null,
    seenReviews?: number,
  ): Answering<Revised>;
  /**
   * Has Masthead try once more to copy an image from another server. For whoever
   * may change the post, whatever its status. If there is a copy, nothing
   * changes. Once it is `ok`, the image is `COPYING` or `COPIED`.
   */
  copyAgain(postId: string, url: string): Answering;
  /**
   * `on` is the post as it was on the screen: `seenIn` in `revision.ts`. If it
   * has another text or other places by now, it ends in `CONFLICT`, so nobody
   * asks for a review of words that they haven't seen.
   */
  submit(postId: string, on: SeenWithPlaces): Answering;
  /**
   * Also takes an approved post back, and its approval with it. `seen` is what
   * was on the screen, not the newest: if there is another text or review by now
   * it ends in `CONFLICT`, and in `REFUSED` if the post is at another step. So
   * nobody throws away an approval that has just come in.
   */
  withdraw(postId: string, seen: SeenStep): Answering;
  /**
   * Takes an approved post back and asks for a review at once. Pressed twice, or
   * after somebody has approved it again, the second one has to change nothing.
   */
  resubmit(postId: string, seen: SeenStep): Answering;
  /** `seen` as in `withdraw`. */
  archive(postId: string, seen?: SeenStep): Answering;
  restore(postId: string): Answering;
  comment(postId: string, text: string): Answering;
  removeComment(postId: string, commentId: string): Answering;
}

/**
 * A verdict takes the post as the person had it before them, and counts only
 * for that text.
 */
export interface ReviewActions {
  /** Ends in whether the post is approved now, or still waits for others. */
  approve(read: PostDoc): Answering<"approved" | "waiting">;
  requestChanges(read: PostDoc, comment: string): Answering;
  /** The same for one place whose text was changed after publishing started. */
  approveDestination(
    read: PostDoc,
    channelId: string,
  ): Answering<"approved" | "waiting">;
  requestDestinationChanges(
    read: PostDoc,
    channelId: string,
    comment: string,
  ): Answering;
}

export interface PlanActions {
  schedule(postId: string, slot: SlotChoice): Answering;
  unschedule(postId: string): Answering;
  /**
   * Two posts trade their times, both or neither. If the first has none, the
   * other is left without one. With `seen`, it ends in `REFUSED` if one of them
   * has another time by now, so nobody gets a slot that nobody chose.
   *
   * What they trade is the time. A slot may have been changed since it was
   * given, so whoever carries this out names the slot that `slotAt` finds there
   * now, or none.
   */
  swapSlots(postId: string, otherId: string, seen?: SeenSlots): Answering;
  /**
   * `REFUSED` with the words of `whyNotNow` in `now.ts`, which the page asks
   * before it offers this. A newsroom decides by the same check.
   */
  publishNow(postId: string): Answering;
}

/**
 * What people decide about a place once the post is on its way. `seenAt` is the
 * `at` of its delivery as they have it before them. If something has happened
 * since, it ends in `CONFLICT`: a decision that arrives late could send a post a
 * third time, though nobody has looked for it.
 */
export interface DeliveryActions {
  /** What can be done about each of its places, for editors and admins. */
  knownPlaces(postId: string): Answering<KnownPost>;
  /**
   * After a look at the channel: the post is there. `LINK_NEEDED` if others wait
   * for its link and none is given. With one, it is looked at as in `saveLink`.
   */
  confirmSent(
    postId: string,
    channelId: string,
    seenAt: string,
    link?: PostLink,
  ): Answering;
  /**
   * After a look at the channel: it isn't there. Or it had failed. `ONLY_SKIP`
   * if it points to an article that was taken down.
   */
  sendAgain(postId: string, channelId: string, seenAt: string): Answering;
  /**
   * The link of what a person published by hand. `LINK` if it can't be that, and
   * `LINK_UNSURE` if somebody has to look.
   */
  saveLink(
    postId: string,
    channelId: string,
    seenAt: string,
    link: PostLink,
  ): Answering;
  /**
   * Leaves a place out. What is out already counts as `SENT` then. If nothing
   * has gone out, the post is a draft again: its `returnReason` and `mayBeOut`
   * say where it may be all the same.
   */
  skip(postId: string, channelId: string, seenAt: string): Answering;
  /** Changes the one text that a channel refused. */
  changeRefused(
    postId: string,
    channelId: string,
    change: Typed<ActionInput<"reopenDestination">>,
    seenAt: string,
  ): Answering;
  takeOffBlog(postId: string): Answering;
}

export interface SettingsOptions {
  /** Said by the person after a `USED_BEFORE`: they want the address anyway. */
  takeOver?: boolean;
}

/** For admins. */
export interface PublicationActions {
  /** What may keep posts from going out. Everybody may ask. */
  publishing(): Answering<PublishingState>;
  /** Where the blog's articles live. Everybody may ask. */
  site(): Answering<Site>;
  /**
   * Both addresses at once, in place of what was there. The site is called each
   * time, so the same ones once more are a test. `SITE_ADDRESS` and
   * `REFRESH_URL` say what is wrong with one of them.
   */
  setSite(
    choice: SiteChoice,
    options?: { newSecret?: boolean },
  ): Answering<SavedSite>;
  /**
   * Changes a slot, or settings with another time zone, and moves the planned
   * posts along with their slots: all of it or nothing. `seen` is every post in
   * a slot that the change concerns, as `slotChange` in `slot-moves.ts` lists
   * them. If one of them isn't as the person saw it any more, or another one has
   * come, it is `REFUSED` with its name.
   */
  replan(
    change:
      | { settings: SettingInput<"updateSettings"> }
      | { slot: Saved<SettingInput<"saveSlot">> },
    seen: readonly SeenPost[],
    options?: SettingsOptions,
  ): Answering;
  updateSettings(
    change: SettingInput<"updateSettings">,
    options?: SettingsOptions,
  ): Answering;
  setReviewRules(rules: SettingInput<"setReviewRules">): Answering;
  setAiSettings(change: SettingInput<"setAiSettings">): Answering;
  /** A slot or preset without an id is a new one. Ends in its id. */
  saveSlot(slot: Saved<SettingInput<"saveSlot">>): Answering<string>;
  removeSlot(slotId: string): Answering;
  savePreset(preset: Saved<SettingInput<"savePreset">>): Answering<string>;
  removePreset(presetId: string): Answering;
  /**
   * Ends in the channel's id. It still has to be connected, unless people
   * publish there by hand, as on Substack. Such a channel needs the address of
   * its page instead, and `INVALID` says if it is missing or wrong.
   *
   * The address can't be changed later, on purpose: another address is another
   * channel. Say so wherever the address is shown; `ADDRESS_STAYS` has the words.
   */
  addChannel(
    moduleId: string,
    name: string,
    address?: string,
  ): Answering<string>;
  renameChannel(channelId: string, name: string): Answering;
  setChannelEnabled(channelId: string, enabled: boolean): Answering;
  /** What connecting such a channel takes, as its piece says. */
  connectForm(moduleId: string): Answering<ConnectForm>;
  /**
   * Keeps the keys in place of those that were there, and tries them. They never
   * come back out of the server. Every field of the form is given, also one that
   * hasn't changed, since nobody can read the old ones again.
   *
   * A service that says no is an answer with a `problem`, not a refusal: the
   * channel has the new keys all the same, and needs others.
   */
  connectChannel(
    channelId: string,
    keys: Readonly<Record<string, string>>,
  ): Answering<ChannelCheck>;
  /**
   * For services with a sign-in of their own. Ends in the address to open. Once
   * the person is back from there, `testChannel` finds out whether it worked.
   */
  signInToChannel(channelId: string): Answering<{ address: string }>;
  /** Tries the connection, and counts a newsletter's readers. Posts nothing. */
  testChannel(channelId: string): Answering<ChannelCheck>;
  /** Deletes the keys. The channel stays, and gets nothing. */
  disconnectChannel(channelId: string): Answering;
  /** What removing the channel would change. Ask before removing it. */
  channelUse(channelId: string): Answering<ChannelUse>;
  removeChannel(channelId: string): Answering;
  addMember(member: { address: string; name: string; role: Role }): Answering;
  setMemberRole(memberId: string, role: Role): Answering;
  renameMember(memberId: string, name: string): Answering;
  removeMember(memberId: string): Answering;
}

type Saved<T extends { id: string }> = Omit<T, "id"> & { id?: string };

export type Actions = WritingActions &
  ReviewActions &
  PlanActions &
  DeliveryActions &
  PublicationActions &
  AiActions;

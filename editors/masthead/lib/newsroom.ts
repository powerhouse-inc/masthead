/**
 * What stands between the app and the world. Views read a `Snapshot` and call
 * the functions in it; none of them knows where the data comes from. In Connect
 * that will be the Switchboard and the reactor, in the dev page and in tests it
 * is `memory-newsroom.ts`.
 */
import type { GlobalStateOf } from "document-model";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import type { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import type { IntegrationModule } from "../../../integrations/types.js";
import type { Problem } from "../../../lib/compose.js";
import type { Role } from "../../../lib/roles.js";

export type PostState = GlobalStateOf<typeof Post>;
export type PublicationState = GlobalStateOf<typeof Publication>;
export type Destination = PostState["destinations"][number];
export type Delivery = PostState["deliveries"][number];
export type Slot = PublicationState["slots"][number];
export type Channel = PublicationState["channels"][number];

/** The text of a post when all of it was last approved. */
export interface ApprovedText {
  title: string;
  excerpt: string;
  body: string;
  tags: readonly string[];
  /** Each channel's own text, null where it uses the body. */
  texts: Readonly<Record<string, string | null>>;
}

export interface PostDoc {
  id: string;
  /** Goes up with every action. Changes name the one they were made on. */
  revision: number;
  state: PostState;
  /** Null as long as it was never approved. */
  approved: ApprovedText | null;
}

export interface Me {
  id: string;
  name: string;
  role: Role;
}

// ── answers ───────────────────────────────────────────────────────────────

/** Why something wasn't done. `message` is for people and says what to do. */
export type Refusal =
  /** Somebody else was faster. Nothing was changed. */
  | { code: "CONFLICT"; message: string; newer: PostDoc }
  /** What still stands in the way of a review. */
  | { code: "PROBLEMS"; message: string; problems: readonly Problem[] }
  | { code: RefusalCode; message: string };

export type RefusalCode =
  /** Not with this role, or not on somebody else's post. */
  | "FORBIDDEN"
  /** A rule of the document or the publication, such as approving one's own words. */
  | "REFUSED"
  /** Another post has this slot. */
  | "SLOT_TAKEN"
  /** What was typed can't be right, such as a link to another site. */
  | "INVALID"
  | "SIGNED_OUT"
  | "OFFLINE"
  | "FAILED";

/** A result, or why there is none. Actions never throw. */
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

export interface NewPost {
  title: string;
  brief?: string;
  status: "IDEA" | "DRAFT";
  destinations: readonly DestinationChoice[];
  /** Only editors may choose one. */
  slot?: SlotChoice;
}

/** When a post goes out, and the slot that time comes from, if any. */
export interface SlotChoice {
  at: Date;
  slotId?: string;
}

/** Changes that name a `revision` end in `CONFLICT` if the post has moved on. */
export interface WritingActions {
  /** Ends in the new post's id. */
  createPost(post: NewPost): Answering<string>;
  /** Ends in the post's new revision. */
  editPost(
    postId: string,
    change: Typed<ActionInput<"editContent">>,
    revision: number,
  ): Answering<number>;
  editBrief(postId: string, brief: string): Answering;
  setDestinations(
    postId: string,
    destinations: readonly DestinationChoice[],
    revision: number,
  ): Answering<number>;
  editDestination(
    postId: string,
    channelId: string,
    change: Typed<ActionInput<"editDestination">>,
    revision: number,
  ): Answering<number>;
  removeDestination(postId: string, channelId: string): Answering;
  /** Ends in the media's id. */
  addMedia(
    postId: string,
    file: File,
    about: { alt: string; aiGenerated: boolean },
  ): Answering<string>;
  describeMedia(postId: string, mediaId: string, alt: string): Answering;
  removeMedia(postId: string, mediaId: string): Answering;
  setCover(postId: string, mediaId: string | null): Answering;
  submit(postId: string): Answering;
  withdraw(postId: string): Answering;
  archive(postId: string): Answering;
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
  approveDestination(read: PostDoc, channelId: string): Answering;
  requestDestinationChanges(
    read: PostDoc,
    channelId: string,
    comment: string,
  ): Answering;
}

export interface PlanActions {
  schedule(postId: string, slot: SlotChoice): Answering;
  unschedule(postId: string): Answering;
  /** Two posts trade their times. */
  swapSlots(postId: string, otherId: string): Answering;
  publishNow(postId: string): Answering;
}

export interface DeliveryActions {
  /** After a look at the channel: the post is there. */
  confirmSent(postId: string, channelId: string, url?: string): Answering;
  /** After a look at the channel: it isn't there. Or it had failed. */
  sendAgain(postId: string, channelId: string): Answering;
  /** The link of what a person published by hand. */
  saveLink(postId: string, channelId: string, url: string): Answering;
  skip(postId: string, channelId: string): Answering;
  /** Changes the one text that a channel refused. */
  changeRefused(
    postId: string,
    channelId: string,
    change: Typed<ActionInput<"reopenDestination">>,
  ): Answering;
  takeOffBlog(postId: string): Answering;
}

/** For admins. */
export interface PublicationActions {
  updateSettings(change: SettingInput<"updateSettings">): Answering;
  setReviewRules(rules: SettingInput<"setReviewRules">): Answering;
  setAiSettings(change: SettingInput<"setAiSettings">): Answering;
  /** A slot or preset without an id is a new one. Ends in its id. */
  saveSlot(slot: Saved<SettingInput<"saveSlot">>): Answering<string>;
  removeSlot(slotId: string): Answering;
  savePreset(preset: Saved<SettingInput<"savePreset">>): Answering<string>;
  removePreset(presetId: string): Answering;
  /** Ends in the channel's id. It still has to be connected. */
  addChannel(moduleId: string, name: string): Answering<string>;
  renameChannel(channelId: string, name: string): Answering;
  setChannelEnabled(channelId: string, enabled: boolean): Answering;
  removeChannel(channelId: string): Answering;
  addMember(member: { address: string; name: string; role: Role }): Answering;
  setMemberRole(memberId: string, role: Role): Answering;
  renameMember(memberId: string, name: string): Answering;
  removeMember(memberId: string): Answering;
}

type Saved<T extends { id: string }> = Omit<T, "id"> & { id?: string };

export interface AiActions {
  /** Titles that fit the publication and that it hasn't had yet. */
  findIdeas(slot: SlotChoice): Answering<readonly string[]>;
}

export type Actions = WritingActions &
  ReviewActions &
  PlanActions &
  DeliveryActions &
  PublicationActions &
  AiActions;

// ── what there is ─────────────────────────────────────────────────────────

export interface NewPublication {
  name: string;
  /** Whoever creates it is its first admin. */
  myName: string;
  /** IANA name. */
  timezone: string;
  language: string;
}

/** A publication has a drive of its own, which Masthead makes and closes. */
export interface NewDrive {
  driveId: string;
  /** Where Connect gets it from, `https://…/d/…`. */
  address: string;
}

/** A publication that the person works in. */
export interface Ready {
  status: "ready";
  publication: { id: string; state: PublicationState };
  posts: readonly PostDoc[];
  me: Me;
  /** The publication's review rules, and who may review, at this moment. */
  rules: ReviewRules;
  /** The server's clock minus this device's, in milliseconds. */
  offset: number;
  online: boolean;
  /** What the publication's channels can be. */
  modules: readonly IntegrationModule[];
  /** Whether the AI has a key. Without one nothing offers it. */
  hasAi: boolean;
  /** For admins: who else can change the drive, past Masthead's rules. */
  warning: string | null;
  actions: Actions;
}

/** Each state holds what a person can do in it. */
export type Snapshot =
  | { status: "loading" }
  | { status: "signed-out"; signIn(): void }
  /** The environment lacks settings. `missing` says what to do, line by line. */
  | { status: "not-ready"; missing: readonly string[]; retry(): void }
  /**
   * The drive that is open has none, and never will: a new publication gets a
   * new drive. `createPublication` is null for those who may not, and then
   * `reason` says whom to ask.
   */
  | {
      status: "no-publication";
      reason: string | null;
      createPublication:
        | ((publication: NewPublication) => Answering<NewDrive>)
        | null;
    }
  | { status: "not-a-member"; reason: string; address: string }
  /** Somebody opened the drive again. Nothing works until it is closed. */
  | {
      status: "drive-open";
      reason: string;
      protect: (() => Answering) | null;
    }
  | { status: "failed"; message: string; retry(): void }
  | Ready;

export interface Newsroom {
  /** The same object until something changes. */
  snapshot(): Snapshot;
  subscribe(onChange: () => void): () => void;
}

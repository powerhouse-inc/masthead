/**
 * What stands between the app and the world. Views read a `Snapshot` and call
 * the functions in it; none of them knows where the data comes from. In Connect
 * that will be the Switchboard and the reactor, in the dev page and in tests it
 * is `memory-newsroom.ts`.
 *
 * Every newsroom keeps these promises:
 * - An answer comes only after the snapshot holds the change, so whoever waits
 *   for it can go on with what the snapshot says.
 * - Once the snapshot is `ready` it stays so through every passing failure, and
 *   only `online` changes. People have half-written texts in the app, and they
 *   are lost as soon as it is taken away. It leaves `ready` only when the person
 *   signs out or may no longer be here.
 * - Every action ends. If no answer comes within a minute or so, it ends in
 *   `FAILED`. Ideas wait for each other, so one without an end would stop all.
 * - Refusals read as `refusalOf` in `refusals.ts` puts them, but for `CONFLICT`
 *   and `PROBLEMS`, which a newsroom has to handle before it: see `actions.ts`.
 *
 * The Composer saves by itself and builds on these as well. It loses no word if
 * one of them is broken, but people see an error, a clash with themselves, or
 * words too late. `views/composer/unkind.test.ts` tries it.
 * - `OFFLINE` only while `online` is false, and `online` is true again as soon
 *   as the server answers: that is when the page saves what is waiting.
 *   Otherwise it tries again only after 4, 10, 30 and then every 60 seconds.
 * - `SIGNED_OUT` only if the snapshot leaves `ready` at the same time, or
 *   shortly after. Once the same person is `ready` again, all is saved.
 * - Every request ends in an answer. One that never does holds up all that this
 *   person changes in the post after it.
 * - `revision` of a post never goes back, neither in the snapshot nor in the
 *   `newer` of a `CONFLICT`. The page ignores an older post, and a conflict with
 *   one counts as a failure.
 * - A text is stored exactly as it was sent, with its spaces and empty lines.
 * - What is wrong with one text, such as its length, is refused with that text.
 *   After a refusal of several at once, the page sends each by itself.
 * - `authors` covers the whole history of a post. Words from before what is
 *   known have `by: null`, and the page names nobody for them.
 * - Nobody takes back an approval that wasn't on their screen. A change names
 *   the reviews that were seen, uploads included, and `resubmit` always: see
 *   `Seen` in `actions.ts`. The page checks before it sends, but only the server
 *   can tell what came in on the way.
 */
import type { GlobalStateOf } from "document-model";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import type { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import type { IntegrationModule } from "../../../integrations/types.js";
import type { Role } from "../../../lib/roles.js";
import type { Actions, AiState, Answering } from "./actions.js";
import type { Authors } from "./authors.js";

export type * from "./actions.js";

export type PostState = GlobalStateOf<typeof Post>;
export type PublicationState = GlobalStateOf<typeof Publication>;
export type Destination = PostState["destinations"][number];
export type Delivery = PostState["deliveries"][number];
export type Slot = PublicationState["slots"][number];
export type Channel = PublicationState["channels"][number];

/**
 * All that an approval covers, as it was when all of it was last approved, with
 * who wrote it and who approved it. A place that was changed and approved after
 * publishing had started is in it as it was approved then.
 *
 * Whether it still counts depends on the rules of today, and on whether somebody
 * took an approval back: ask `blackVersion`.
 */
export type ApprovedVersion = Pick<
  PostState,
  | "title"
  | "slug"
  | "excerpt"
  | "body"
  | "tags"
  | "media"
  | "coverId"
  | "destinations"
  | "contentRevision"
  | "contributors"
  | "reviews"
>;

/** An image in a text that lies on another server. */
export interface OutsideImage {
  /** Its address, as the text has it. */
  url: string;
  /** `COPYING` until Masthead has its copy, or knows that it can't get one. */
  state: "COPYING" | "COPIED" | "FAILED";
  /**
   * What went wrong last, for people. Always there once it is `FAILED`. While it
   * is `COPYING` it may be, too: Masthead tries by itself for up to 45 minutes.
   */
  why: string | null;
}

/** A channel on which a post is out already, or may be. */
export interface MayBeOut {
  channelId: string;
  /**
   * `SENT`: it is there, in this version or an earlier one. `SENDING`: it was
   * handed over, and there is no answer yet. `UNCLEAR`: nobody knows.
   */
  state: "SENT" | "SENDING" | "UNCLEAR";
  at: string | null;
  url: string | null;
}

export interface PostDoc {
  id: string;
  /** Goes up with every action, a comment included. */
  revision: number;
  /** `contentRevision` goes up with every change that an approval covers. */
  state: PostState;
  /** Null as long as it was never approved. */
  approved: ApprovedVersion | null;
  /**
   * Whose words these are. Like `approved` it comes from the post's history: go
   * through the changes with `authorsAfter`.
   */
  authors: Authors;
  /** Who last changed something that an approval covers, or the brief. */
  changedBy: string | null;
  /**
   * The images from other servers in its texts, as `outsideIn` in `outside.ts`
   * finds them, once the post was sent for a review. Masthead copies them then,
   * and the copies go out. A state can change without a new `revision`, and the
   * snapshot has to tell. Empty while the post is written.
   *
   * As long as one isn't `COPIED`, `approve` and `approveDestination` end in
   * `REFUSED`, with the words of `whyImagesWait`.
   */
  outside: readonly OutsideImage[];
  /**
   * Where it may be out already, whatever `state` says: a draft that was
   * published before looks like any other one. Like `outside`, it can change
   * without a new `revision`. Whoever approves has to see it.
   */
  mayBeOut: readonly MayBeOut[];
}

export interface Me {
  id: string;
  name: string;
  role: Role;
}

// ── what there is ─────────────────────────────────────────────────────────

export interface NewPublication {
  name: string;
  /** Whoever creates it is its first admin. */
  myName: string;
  /** IANA name. */
  timezone: string;
  language: string;
}

/** The drive of a publication, which has no other in it. */
export interface NewDrive {
  driveId: string;
  /** Where Connect gets it from, `https://…/d/…`. */
  address: string;
}

/** Somebody else who has a post open. */
export interface Presence {
  postId: string;
  personId: string;
  /** They have changed something in the last moments. */
  isWriting: boolean;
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
  /**
   * The server's time of its last answer, in milliseconds, as long as there may
   * be news since: the page was opened with a copy from an earlier visit, somebody
   * has come back to it, or the connection was lost. The next answer takes it
   * away. Until then people can read and write. Nothing can be submitted,
   * approved, moved or published: see `whyWait`. Every action waits for the
   * server, or ends in `OFFLINE`.
   */
  asOf?: number;
  /** What the publication's channels can be. */
  modules: readonly IntegrationModule[];
  /** Whether the AI has a key. Without one nothing offers it. */
  hasAi: boolean;
  /** The same for the settings, with what is missing and whose key it is. */
  ai: AiState;
  /**
   * Why no channel with a service behind it can be connected or get a post, and
   * what to do about it. Null if they can. The blog, and what people publish by
   * hand, work without.
   */
  workflowsMissing: string | null;
  /**
   * Whether people can create workflows of their own on this Switchboard. Those
   * can read every draft, so admins have to be told.
   */
  workflowsNearby: boolean;
  /** Whether the Switchboard itself doesn't check the roles, for admins. */
  rolesByMastheadOnly: boolean;
  /**
   * Where Connect gets the publication from. Whoever is added as a member needs
   * it. Null if the Switchboard doesn't know its own address.
   */
  driveAddress: string | null;
  /**
   * Where readers find the blog: the built-in one, or the publication's own
   * site. Null if the Switchboard doesn't know its own address.
   */
  blogAddress: string | null;
  /** For admins: who else can change the drive, past Masthead's rules. */
  warning: string | null;
  /**
   * Left out if `posts` has every post there is. Otherwise what went out before
   * `since` may be missing, and only that: everything that is still to come, or
   * needs somebody, is always there.
   */
  older?: {
    since: number;
    /** After it, `posts` has everything from that moment on. */
    load: (from: number) => Answering;
  };
  /** Ends in an address that an `<img>` or `<video>` can show. */
  loadMedia: (ref: string) => Answering<string>;
  /** The same for Masthead's copy of an image from another server. */
  loadCopy: (postId: string, url: string) => Answering<string>;
  /** Asks the server for its time again. The clock calls it after a jump. */
  syncTime: () => void;
  /** Who else has a post open. Empty where the newsroom can't tell. */
  here: readonly Presence[];
  /**
   * Tells the others which post one has open, and whether one is writing. Null
   * once it is closed. Nothing depends on it, so it has no answer.
   */
  lookAt: (postId: string | null, isWriting?: boolean) => void;
  actions: Actions;
}

/** Each state holds what a person can do in it. */
export type Snapshot =
  | { status: "loading" }
  | { status: "signed-out"; signIn(): void }
  /** The environment lacks settings. `missing` says what to do, line by line. */
  | { status: "not-ready"; missing: readonly string[]; retry(): void }
  /**
   * The drive that is open has none. A new publication is set up in it, or gets
   * a new drive where the Switchboard's reactor enforces policies. `createPublication` is null for those who may not, and then
   * `reason` says whom to ask. Tried again after a failure, it finishes the same
   * publication and doesn't make a second: see `withOneOrigin`.
   */
  | {
      status: "no-publication";
      reason: string | null;
      createPublication:
        | ((publication: NewPublication) => Answering<NewDrive>)
        | null;
    }
  | { status: "not-a-member"; reason: string; address: string }
  | {
      status: "failed";
      /** If it is something else than that it didn’t load. */
      title?: string;
      message: string;
      retry(): void;
    }
  | Ready;

export interface Newsroom {
  /** The same object until something changes. */
  snapshot(): Snapshot;
  subscribe(onChange: () => void): () => void;
  /**
   * The person has gone, and it never comes back to life. If they sign in again,
   * there is another newsroom.
   */
  isOver?(): boolean;
}

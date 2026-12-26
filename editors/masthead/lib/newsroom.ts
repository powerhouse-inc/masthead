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
 * - Refusals read as `refusalOf` in `refusals.ts` puts them, but for `CONFLICT`
 *   and `PROBLEMS`, which a newsroom has to handle before it: see `actions.ts`.
 */
import type { GlobalStateOf } from "document-model";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import type { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import type { IntegrationModule } from "../../../integrations/types.js";
import type { Role } from "../../../lib/roles.js";
import type { Actions, AiState, Answering } from "./actions.js";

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

export interface PostDoc {
  id: string;
  /** Goes up with every action, a comment included. */
  revision: number;
  /** `contentRevision` goes up with every change that an approval covers. */
  state: PostState;
  /** Null as long as it was never approved. */
  approved: ApprovedVersion | null;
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
  /** Asks the server for its time again. The clock calls it after a jump. */
  syncTime: () => void;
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
  | { status: "failed"; message: string; retry(): void }
  | Ready;

export interface Newsroom {
  /** The same object until something changes. */
  snapshot(): Snapshot;
  subscribe(onChange: () => void): () => void;
}

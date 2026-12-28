/**
 * What the parts of the publisher share: the post as it is while its locks are
 * held, what one look at it comes to, and how anything is written into it.
 */
import type { ActionOf, GlobalStateOf } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import type { Engine } from "../engine/engine.js";
import type { checkHistory } from "../permissions/audit.js";
import type { DriveId, PublicationDocument } from "../permissions/find.js";
import { switchboard } from "../permissions/switchboard.js";
import type { PostDocument } from "../post-access.js";
import { write } from "../writes.js";
import type { BlogPlace } from "./blog.js";
import type { Wanted } from "./files.js";
import type { FileRow, Ledger, Row } from "./ledger.js";
import type { Guarded, Line, NeverOut } from "./proof.js";
import { shortened, type Known } from "./results.js";

const { actions } = Post;
export type PostAction = ActionOf<typeof Post>;
export type State = GlobalStateOf<typeof Post>;
export type Delivery = State["deliveries"][number];
export type PublicationState = GlobalStateOf<typeof Publication>;

/**
 * What is known of a post's history. "Later" means that it couldn't be read just
 * now, which says nothing of the post, so it never ends anything.
 */
export type History =
  | Awaited<ReturnType<typeof checkHistory>>
  | { ok: false; later: string };

export interface PublisherParts {
  ledger: Ledger;
  engine: Pick<
    Engine,
    "available" | "accountOf" | "check" | "send" | "outcome"
  >;
  blog: () => BlogPlace;
  /** Tells one connection of a channel from the next, if it has any. */
  connectionOf: (channelId: string) => Promise<string | undefined>;
  /** Where files are served, without a slash at the end. */
  mediaBase: () => string;
  /** Gets a file, or a row that says why it can't be had. Never throws. */
  getFile: (wanted: Wanted, postId: string) => Promise<FileRow>;
  checkHistory: (postId: string, publicationId: string) => Promise<History>;
  /** Another post of the publication that has the address on the blog. */
  addressTakenBy: (
    publicationId: string,
    slug: string,
    postId: string,
  ) => Promise<string | undefined>;
  /**
   * Finishes a swap of times that a crash has cut in half, or says why nobody
   * can. Undefined if there is none. Hold the publication's lock.
   */
  settleSwap: (
    postId: string,
    publication: PublicationDocument,
  ) => Promise<
    { isDone: true } | { isDone: false; reason: string } | undefined
  >;
  sleep: (ms: number) => Promise<void>;
}

/** Notes that a post isn't published, for admins, and says it in the log once. */
export type Hold = (
  post: PostDocument,
  reason: string,
  passes: boolean,
) => Promise<void>;

/** The post and its publication, as they are while both locks are held. */
export interface At {
  driveId: DriveId;
  publication: PublicationDocument;
  post: PostDocument;
}

/** What goes on with a delivery outside the locks. */
export interface Task {
  deliveryId: string;
  /** Whether it has brought something that the post doesn't say yet. */
  run: () => Promise<boolean>;
}

/** What this process does outside the locks. */
export interface Flight {
  /** Whether it is busy with the delivery. */
  isFlying: (row: Row) => boolean;
  /** When the send itself began. */
  begunAt: (row: Row) => number | undefined;
  /** When this process began to ask what became of the delivery. */
  askedAt: (row: Row) => number | undefined;
  /** What waits in its channel's line, and certainly hasn't begun. */
  inLine: Line["proofFor"];
}

export interface Step {
  /** To begin once the locks are free. */
  tasks: Task[];
  /** Files to get before the next look. */
  wanted: Wanted[];
  /** Something couldn't be read just now, and is asked for again soon. */
  isLater?: boolean;
  /** When to look again, in the time of `Date`, or null for not by itself. */
  next: number | null;
}

export const nothing = (next: number | null = null): Step => ({
  ...{ tasks: [], wanted: [] },
  next,
});

export type IsOn = Awaited<ReturnType<Engine["available"]>>;

/**
 * What is known of the history of the post as it is now. Undefined if that isn't
 * known yet: then it is asked for, outside the locks, and the post is looked at
 * again. It can take more than a minute while somebody disturbs it.
 */
export type HistoryOf = (at: At) => History | undefined;

/** What a look knows of the world around the post. */
export interface Moment {
  historyOf: HistoryOf;
  /** When the look began. */
  since: string;
  isOn: IsOn;
  isClosed: boolean;
}

export const SECOND = 1000;
const HOUR = 3600 * SECOND;
/** How soon the engine is asked again about a post that is on its way. */
export const ASK_AGAIN = 15 * SECOND;
/** How soon a post is looked at again that is held back for now. */
export const HELD_AGAIN = 60 * SECOND;
/** After that, nobody expects an answer any more. */
export const NO_ANSWER = HOUR;

export const iso = (time = Date.now()) => new Date(time).toISOString();

export const isFinal = ({ status }: Pick<Delivery, "status">) =>
  status === "SENT" || status === "SKIPPED";
export const isPending = ({ status }: Pick<Delivery, "status">) =>
  status === "QUEUED" || status === "WAITING";

/** The post says that it is on its way, and it was never handed over. */
const isTaken = (rows: readonly Row[], { channelId, status }: Delivery) =>
  status === "SENDING" &&
  rows.some((row) => row.channel_id === channelId && row.state === "ready");

/**
 * The post with whatever a crash has left right before its hand-over in line
 * again, so that nothing treats it as if it were on its way.
 */
export const inLineAgain = (state: State, rows: readonly Row[]): State => ({
  ...state,
  deliveries: state.deliveries.map((delivery) =>
    isTaken(rows, delivery) ? { ...delivery, status: "QUEUED" } : delivery,
  ),
});

// ── reading and writing ───────────────────────────────────────────────────

export async function readPost(
  postId: string,
): Promise<PostDocument | undefined> {
  const [found] = await switchboard().client.read.getMany([postId]);
  return Post.utils.isDocumentOfType(found) && found.header.id === postId
    ? found
    : undefined;
}

/** Writes into the post, and gives it as it is then. */
export async function changed(at: At, steps: PostAction[]): Promise<At> {
  if (steps.length === 0) return at;
  const { client: clients } = switchboard();
  await write({ clients }, Post, at.post, steps);
  const post = await readPost(at.post.header.id);
  if (!post) throw new Error("The post is gone");
  return { ...at, post };
}

/**
 * What a place comes to. Whatever says that it wasn't sent, or lets it be sent
 * again, needs the proof, or says that it may be out.
 */
export type Told = (
  | { status: "SENDING" | "SENT" | "UNCLEAR" | "NEEDS_ACTION" }
  | { status: "FAILED"; proof: NeverOut; error: string }
  | { status: "QUEUED" | "WAITING"; proof: NeverOut | Guarded }
  | ({ status: "SKIPPED" } & LeftOut)
) & { url?: string; error?: string; at?: string };
/** A place that is left out is forgotten, unless it says what may be out. */
export type LeftOut =
  | { proof: NeverOut; error?: undefined }
  | { error: string };

/** The only way in which Masthead itself writes into a delivery. */
export const record = (
  channelId: string,
  { sends }: Pick<Row, "sends">,
  { status, url, error, at = iso() }: Told,
) =>
  actions.recordDelivery({
    ...{ channelId, status, attempts: sends, at },
    url: url ?? null,
    // It can hold what a platform has answered.
    error: error == null ? null : shortened(error),
  });

export const resultIn = ({ result }: Row) =>
  result === null ? undefined : (JSON.parse(result) as Known);

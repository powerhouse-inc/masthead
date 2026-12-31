/**
 * One copy of a publication and its posts, for all of its members. Every answer
 * comes from it at one moment, so what an answer says belongs together, and
 * nothing in it ever goes back.
 *
 * It hears of each change (`news.ts`), and reads again what has changed before
 * the next answer. So nobody gets a state from before a change that was answered
 * already, and where nothing has changed nothing is read.
 */
import { randomUUID } from "node:crypto";
import type { GlobalStateOf } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { fits, hasGap, NOBODY, type Authors } from "../../../lib/authors.js";
import { wordsOf } from "../../../lib/words.js";
import type { Role } from "../../../lib/roles.js";
import { ownTables } from "../accepted.js";
import { logFailure } from "../errors.js";
import { approvedWith, type ApprovedVersion } from "../approved.js";
import { ifNotGone } from "../permissions/by-id.js";
import { madeFor } from "../permissions/create.js";
import {
  findPublication,
  isPostOf,
  type DriveId,
  type PublicationDocument,
} from "../permissions/find.js";
import { peopleIn } from "../permissions/groups.js";
import { switchboard } from "../permissions/switchboard.js";
import type { PostDocument } from "../post-access.js";
import { writersOf, type Found } from "./history.js";
import { mayBeOutOf, type MayBeOut } from "./out.js";
import { outsideImagesOf, type OutsideImage } from "./outside.js";
import { Presence } from "./presence.js";
import { changesOf, rowsFor, saveRow } from "./rows.js";

type State = GlobalStateOf<typeof Post>;

/** A post, as the page gets it. */
export interface RoomPost {
  id: string;
  /** `header.revision.global`. Goes up with everything that happens to it. */
  revision: number;
  changedAt: string;
  state: State;
  approved: ApprovedVersion | null;
  authors: Authors;
  changedBy: string | null;
  outside: OutsideImage[];
  mayBeOut: MayBeOut[];
}

interface Entry {
  /** The room's version when this last changed. */
  version: number;
  revision: number;
  /** In milliseconds, or null for a post that something can still happen to. */
  restsSince: number | null;
  /** Null for one that rests, until somebody asks for it. */
  post: RoomPost | null;
}

export interface Actor {
  id: string;
  name: string;
  role: Role;
}

const ROLES: Role[] = ["AUTHOR", "EDITOR", "ADMIN"];
/** So many documents are read at once, */
const PAGE = 100;
/** and the history of so many, where that is needed. */
const TOGETHER = 10;
/** So many posts that rest are kept, and as many given at once. */
export const MOST_RESTING = 500;

/**
 * So often a reading begins again because something has changed meanwhile. Each
 * takes milliseconds, and a change much longer, so it ends long before.
 */
const MOST_PASSES = 50;

/** So long after it failed, a post's history is looked at again. */
const UNNAMED_MS = 60_000;

/** Whether everything has happened to a post that will by itself. */
const isResting = ({ status }: State) =>
  status === "PUBLISHED" || status === "ARCHIVED";

/** What can change without a new revision. */
const besides = (post: RoomPost) => {
  const { approved, authors, changedBy, outside, mayBeOut } = post;
  return JSON.stringify([approved, authors, changedBy, outside, mayBeOut]);
};

export class Room {
  /** Another one after a restart: then everybody gets everything once. */
  readonly epoch = randomUUID().slice(0, 8);
  readonly presence = new Presence();
  version = 1;
  /** When somebody last asked. */
  usedAt = Date.now();
  isLoaded = false;

  private current?: {
    document: PublicationDocument;
    version: number;
    /** Who is in the group of each role. */
    people: Record<Role, string[]>;
  };
  private readonly entries = new Map<string, Entry>();
  /**
   * The posts that aren't there any more, and since which version. It only
   * grows, by one id for each post that is deleted, which nobody does here.
   */
  private readonly gone = new Map<string, number>();
  /** What has changed and wasn't read since. */
  private readonly stale = new Set<string>();
  /** Whose words these hold couldn't be read, and when that was tried. */
  private readonly unnamed = new Map<string, number>();
  /** Whose history didn't lead to their text when they were read. */
  private readonly unsure = new Set<string>();
  /** What changes together at this moment, and isn't read until it is over. */
  private readonly held = new Set<string>();
  /**
   * The posts that the reactor couldn't find when they were last read, though
   * they aren't gone. They stay as they were, and are read again each time.
   */
  readonly absent = new Set<string>();
  /** The posts that were made since the copy has begun. */
  private readonly made = new Set<string>();
  /** The publication, once it is known which posts are its own. */
  private listed?: string;
  private fetching: Promise<void> = Promise.resolve();
  private loading?: Promise<void>;
  private running?: Promise<void>;

  constructor(readonly driveId: DriveId) {}

  // ── what it hears ───────────────────────────────────────────────────────

  /** Something has happened to a document. */
  hear(id: string): void {
    if (
      this.listed === undefined ||
      id === this.listed ||
      this.entries.has(id) ||
      this.made.has(id)
    ) {
      this.stale.add(id);
    }
  }

  hearOfNew(postId: string): void {
    this.made.add(postId);
    this.stale.add(postId);
  }

  /** Whether it has this revision already, or a later one. */
  knows(id: string, revision: number): boolean {
    const known =
      id === this.current?.document.header.id
        ? this.current.document.header.revision.global
        : this.entries.get(id)?.revision;
    return known !== undefined && known >= revision && !this.stale.has(id);
  }

  /** Leaves these as they are until the result is called. */
  async hold(ids: readonly string[]): Promise<() => void> {
    // What has happened to them before belongs in the next answer.
    if (this.loading) await this.catchUp();
    for (const id of ids) this.held.add(id);
    // Whatever began in between still reads them as they were.
    await Promise.allSettled([this.running]);
    return () => {
      for (const id of ids) this.held.delete(id);
    };
  }

  // ── what it says ────────────────────────────────────────────────────────

  get publication(): PublicationDocument {
    if (!this.current) throw new Error("The room isn't loaded");
    return this.current.document;
  }

  /**
   * The person as a member. The reactor goes by the groups, and the API must
   * never allow more, so both have to say the same.
   */
  memberOf(personId: string): Actor | undefined {
    const { state } = this.publication;
    const one = state.global.members.find(({ id }) => id === personId);
    if (!one || !this.current?.people[one.role].includes(personId)) {
      return undefined;
    }
    return { id: one.id, name: one.name, role: one.role };
  }

  isThere = (postId: string): boolean => this.entries.has(postId);

  post = (postId: string): RoomPost | undefined =>
    this.entries.get(postId)?.post ?? undefined;

  /** Every post that something can still happen to. */
  unfinished(): RoomPost[] {
    return [...this.entries.values()].flatMap(({ restsSince, post }) =>
      restsSince === null && post ? [post] : [],
    );
  }

  /**
   * What has changed since a version, for somebody who has what rests since
   * `had`, and wants what rests since `from`. With 0 it is everything.
   */
  since(version: number, had: number, from: number) {
    const news = this.newsSince(version, had, from);
    return {
      posts: news.flatMap(([, { post }]) => post ?? []),
      gone: [...this.gone]
        .filter(([, when]) => when > version)
        .map(([id]) => id),
      publication: this.current!.version > version ? this.publication : null,
    };
  }

  private newsSince(version: number, had: number, from: number) {
    return [...this.entries].filter(([, entry]) => {
      const rested = entry.restsSince ?? Infinity;
      return rested >= from && (entry.version > version || rested < had);
    });
  }

  // ── reading ─────────────────────────────────────────────────────────────

  /**
   * Reads what has changed until now. Those who ask at the same time wait for
   * the same reading: that looks for more until the very moment it ends.
   */
  async catchUp(): Promise<void> {
    this.usedAt = Date.now();
    await this.load();
    for (const [id, triedAt] of this.unnamed) {
      if (Date.now() - triedAt >= UNNAMED_MS) this.hear(id);
    }
    if (!this.running && this.due().length > 0) {
      this.running = this.take(this.publication.header.id);
    }
    await this.running;
  }

  /**
   * How far back an answer goes, for somebody who has what rests since `had`,
   * and wants what rests since `from`. Many come in parts, the newest first. 0
   * if there is nothing before.
   */
  reach(from: number, had: number): number {
    const rest = [...this.entries.values()].flatMap(
      ({ restsSince: at }) => at ?? [],
    );
    let reached = Math.min(from, had);
    if (reached < had) {
      const wanted = rest.filter((at) => at < had && at >= from);
      // Those of the same moment stay together.
      if (wanted.length > MOST_RESTING) {
        reached = wanted.sort((one, other) => other - one)[MOST_RESTING - 1];
      }
    }
    return rest.some((at) => at < reached) ? reached : 0;
  }

  /**
   * What `since` would give, and isn't here: `fetch` reads it. Nobody waits for
   * what the reactor can't find.
   */
  missing(version: number, had: number, from: number): string[] {
    return this.newsSince(version, had, from).flatMap(([id, { post }]) =>
      post || this.absent.has(id) ? [] : [id],
    );
  }

  /**
   * Reads posts that rest, for somebody who asks for them. One reading comes
   * after the other, and nobody else waits for them.
   */
  fetch(ids: readonly string[]): Promise<void> {
    const fetching = this.fetching.then(() => this.fetchNow(ids));
    this.fetching = fetching.catch(() => undefined);
    return fetching;
  }

  private async fetchNow(ids: readonly string[]): Promise<void> {
    for (let at = 0; at < ids.length; at += PAGE) {
      const asked = new Map<string, Entry>();
      for (const id of ids.slice(at, at + PAGE)) {
        const entry = this.entries.get(id);
        const isBusy = this.stale.has(id) || this.held.has(id);
        if (entry && !entry.post && !isBusy) asked.set(id, entry);
      }
      if (asked.size === 0) continue;
      const found = await this.readPosts(
        ...([[...asked.keys()], this.publication, new Map()] as const),
      );
      for (const [id, entry] of asked) {
        // If it has changed meanwhile, the copy has it, or reads it next.
        if (this.entries.get(id) !== entry || this.stale.has(id)) continue;
        const post = found.find((one) => one.id === id);
        if (post?.revision === entry.revision) entry.post = post;
        else this.stale.add(id);
      }
    }
  }

  /** Lets go of posts that rest, but for the newest: they can be read again. */
  forgetOld(): void {
    const resting = [...this.entries.values()]
      .filter(({ restsSince: at, post }) => at !== null && post)
      .sort((one, other) => (other.restsSince ?? 0) - (one.restsSince ?? 0));
    for (const entry of resting.slice(MOST_RESTING)) entry.post = null;
  }

  private due(): string[] {
    return [...this.stale].filter((id) => !this.held.has(id));
  }

  private load(): Promise<void> {
    if (this.loading) return this.loading;
    const loading = this.readAll();
    this.loading = loading;
    // Whoever asks next may have more luck.
    loading.catch(() => {
      this.loading = undefined;
    });
    return loading;
  }

  private async readAll(): Promise<void> {
    this.entries.clear();
    this.listed = undefined;
    const found = await findPublication(this.driveId);
    if (!found) throw new Error(`Drive ${this.driveId} has no publication`);
    const { id } = found.header;
    for (const row of await rowsFor(found)) {
      this.entries.set(row.postId, {
        version: 1,
        revision: row.revision,
        restsSince: row.restsSince === null ? null : Date.parse(row.restsSince),
        post: null,
      });
      if (row.restsSince === null) this.stale.add(row.postId);
    }
    this.stale.add(id);
    // Until now it couldn't tell what is its own.
    for (const heard of this.stale) {
      const isOurs = heard === id || this.entries.has(heard);
      if (!isOurs && !this.made.has(heard)) this.stale.delete(heard);
    }
    // From here on it can, and hears of nothing else.
    this.listed = id;
    await this.take(id);
    this.isLoaded = true;
  }

  /**
   * Reads what is due, and then puts all of it into the copy in one step.
   *
   * If something changes while it reads, it may have read one change and not
   * another that came before it. So it goes on until nothing has come in
   * between: then all of it was so at one moment.
   */
  private async take(publicationId: string): Promise<void> {
    const taken = new Set<string>();
    const posts = new Map<string, RoomPost>();
    let publication: Awaited<ReturnType<Room["readPublication"]>> | undefined;
    const kept = new Set<string>();
    try {
      for (let pass = 0; pass < MOST_PASSES; pass++) {
        const ids = this.due();
        if (ids.length === 0) break;
        for (const id of ids) {
          taken.add(id);
          this.stale.delete(id);
        }
        if (ids.includes(publicationId)) {
          publication = await this.readPublication();
        }
        const { document } = publication ?? this.current!;
        const postIds = ids.filter((id) => id !== publicationId);
        for (let at = 0; at < postIds.length; at += PAGE) {
          const page = postIds.slice(at, at + PAGE);
          const found = await this.readPosts(page, document, posts);
          for (const id of page) posts.delete(id);
          for (const post of found) posts.set(post.id, post);
          // Here, as nothing may be waited for once nothing is due any more.
          for (const id of page) {
            kept.delete(id);
            if (!posts.has(id) && (await isOnlyAbsent(id))) kept.add(id);
          }
        }
      }
    } catch (error) {
      // The next one has to, then.
      for (const id of taken) this.stale.add(id);
      this.running = undefined;
      throw error;
    }
    // At once: whoever comes from here on has to begin another one.
    this.running = undefined;
    taken.delete(publicationId);
    for (const id of kept) {
      taken.delete(id);
      this.absent.add(id);
      // The next one looks again.
      this.stale.add(id);
    }
    this.put(taken, posts, publication);
  }

  /** What was read, all at once. Nothing here waits. */
  private put(
    ids: ReadonlySet<string>,
    posts: ReadonlyMap<string, RoomPost>,
    publication: Awaited<ReturnType<Room["readPublication"]>> | undefined,
  ): void {
    const version = this.version + 1;
    let isChanged = false;
    if (publication) {
      const says = ({ document, people }: typeof publication) =>
        JSON.stringify([document.header.revision.global, people]);
      const isOther = !this.current || says(this.current) !== says(publication);
      if (isOther) this.current = { ...publication, version };
      isChanged ||= isOther;
    }
    for (const id of ids) {
      const post = posts.get(id);
      const before = this.entries.get(id);
      const wasAbsent = this.absent.delete(id);
      if (!post) {
        if (!before) continue;
        this.entries.delete(id);
        this.gone.set(id, version);
        isChanged = true;
        continue;
      }
      const isOther =
        wasAbsent ||
        before?.revision !== post.revision ||
        (before.post !== null && besides(before.post) !== besides(post));
      this.entries.set(id, {
        version: isOther ? version : before.version,
        revision: post.revision,
        restsSince: isResting(post.state) ? Date.parse(post.changedAt) : null,
        post,
      });
      this.made.delete(id);
      this.gone.delete(id);
      isChanged ||= isOther;
    }
    if (isChanged) this.version = version;
  }

  private async readPublication() {
    const document = await findPublication(this.driveId);
    if (!document) throw new Error(`Drive ${this.driveId} has no publication`);
    const [authors, editors, admins] = await Promise.all(
      ROLES.map((role) => peopleIn(document, role)),
    );
    const people = { AUTHOR: authors, EDITOR: editors, ADMIN: admins };
    return { document, people };
  }

  /**
   * Whose words a post holds. Undefined if its history can't be had: it is shown
   * without names then, so that one post never keeps all others away.
   */
  private async writersIn(
    document: PostDocument,
    read: ReadonlyMap<string, RoomPost>,
  ): Promise<Found | undefined> {
    const { id } = document.header;
    // What nobody was named for is nothing to go on from.
    const before = this.unnamed.has(id)
      ? undefined
      : (read.get(id) ?? this.entries.get(id)?.post ?? undefined);
    try {
      const { authors, changedBy, isSure } = await writersOf(
        document,
        before && { ...before, isSure: !this.unsure.has(id) },
      );
      this.unnamed.delete(id);
      if (isSure) this.unsure.delete(id);
      else this.unsure.add(id);
      return { authors, changedBy, isSure };
    } catch (error) {
      logFailure(`The history of post ${id} can't be read`, error);
      this.unnamed.set(id, Date.now());
      return undefined;
    }
  }

  private async readPosts(
    ids: readonly string[],
    publication: PublicationDocument,
    /** Those that this reading has already, to go on from. */
    read: ReadonlyMap<string, RoomPost>,
  ): Promise<RoomPost[]> {
    const db = await ownTables();
    // Before the documents, so that no change of one is missed.
    const seen = new Map(ids.map((id) => [id, changesOf(id)]));
    const rows = await db
      .selectFrom("room")
      .selectAll()
      .where("post_id", "in", ids)
      .execute();
    const documents = (
      await switchboard().client.read.getMany([...ids])
    ).filter(
      (one): one is PostDocument =>
        Post.utils.isDocumentOfType(one) &&
        one.state.global.publicationId === publication.header.id &&
        madeFor(one) === this.driveId,
    );
    const versions = await lastVersions(
      documents.map(({ header }) => header.id),
    );
    const out = await mayBeOutOf(documents.map(({ header }) => header.id));
    const readOne = async (
      document: PostDocument,
    ): Promise<RoomPost | undefined> => {
      const { id, lastModifiedAtUtcIso } = document.header;
      const row = rows.find(({ post_id }) => post_id === id);
      const isKnown = row !== undefined && row.revision >= 0;
      // Until it is known once: what broke off while it was made can't be used.
      if (!isKnown && !(await isPostOf(document, publication))) {
        return undefined;
      }
      const { global: revision = 0 } = document.header.revision;
      const noted: Found | undefined =
        isKnown && row.revision === revision
          ? {
              isSure: true,
              authors: JSON.parse(row.authors) as Authors,
              changedBy: row.changed_by,
            }
          : undefined;
      // A post can say something else at the same revision, if what somebody did
      // doesn't count any more.
      const isUpToDate =
        noted &&
        fits(noted.authors, wordsOf(document.state.global)) &&
        // Until 1.0.0-dev.10 a gap was kept, also one that had closed again.
        (this.entries.get(id)?.post || !hasGap(noted.authors));
      const writers = isUpToDate ? noted : await this.writersIn(document, read);
      if (writers) {
        await saveRow(
          {
            ...{ postId: id, publicationId: publication.header.id, revision },
            restsSince: isResting(document.state.global)
              ? lastModifiedAtUtcIso
              : null,
            changedBy: writers.changedBy,
            // Without names the next reading looks at the history again.
            authors: writers.isSure ? writers.authors : {},
          },
          seen.get(id) ?? 0,
          row,
        );
      }
      const { authors, changedBy } = writers ?? NOBODY;
      const last = versions.get(id);
      return {
        ...{ id, revision, changedAt: lastModifiedAtUtcIso },
        state: document.state.global,
        approved: approvedWith(document.state.global, last) ?? null,
        ...{ authors, changedBy },
        outside: await outsideImagesOf(document, publication),
        mayBeOut: out.get(id) ?? [],
      };
    };
    const found: RoomPost[] = [];
    for (let at = 0; at < documents.length; at += TOGETHER) {
      const some = documents.slice(at, at + TOGETHER);
      for (const post of await Promise.all(some.map(readOne))) {
        if (post) found.push(post);
      }
    }
    return found;
  }
}

/** Whether a post that wasn't found isn't gone for certain. */
async function isOnlyAbsent(id: string): Promise<boolean> {
  try {
    await ifNotGone(id);
    return false;
  } catch {
    return true;
  }
}

/** The version of each post that was approved last, as it was kept. */
async function lastVersions(
  ids: readonly string[],
): Promise<Map<string, ApprovedVersion>> {
  if (ids.length === 0) return new Map();
  const db = await ownTables();
  const rows = await db
    .selectFrom("approved")
    .innerJoin(
      (eb) =>
        eb
          .selectFrom("approved")
          .select("post_id as id")
          .select((e) => e.fn.max("number").as("latest"))
          .where("post_id", "in", ids)
          .groupBy("post_id")
          .as("last"),
      (join) =>
        join
          .onRef("last.id", "=", "approved.post_id")
          .onRef("last.latest", "=", "approved.number"),
    )
    .select(["approved.post_id", "approved.version"])
    .execute();
  return new Map(
    rows.map(({ post_id, version }) => [
      post_id,
      JSON.parse(version) as ApprovedVersion,
    ]),
  );
}

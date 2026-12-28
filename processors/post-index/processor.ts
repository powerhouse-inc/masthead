import type {
  DocumentExistence,
  IDocumentIndexer,
  IDocumentView,
} from "@powerhousedao/reactor";
import {
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type {
  DocumentOf,
  OperationWithContext,
  PHDocument,
} from "document-model";
import type { Insertable } from "kysely";
import { Post } from "../../document-models/post/index.js";
import { Publication } from "../../document-models/publication/index.js";
import {
  isMarked,
  madeFor,
} from "../../subgraphs/masthead-api/permissions/create.js";
import { linkIn } from "../../subgraphs/masthead-api/permissions/parents.js";
import {
  introduced,
  isIntroduced,
} from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { up } from "./migrations.js";
import { logFailure } from "../../subgraphs/masthead-api/errors.js";
import { heardOf } from "../../subgraphs/masthead-api/room/news.js";
import {
  patiently,
  sayOnce,
  sleep,
  TooLate,
  WAITS,
  within,
} from "./patience.js";
import { shareLookAgain } from "./queries.js";
import { postRow, publicationRow } from "./rows.js";
import type { DB, PostsTable, PublicationsTable } from "./schema.js";
import { notedDrive } from "./system-drive.js";

/** What the processor looks up in the reactor, past anybody's permissions. */
export interface Reactor {
  documents: Pick<IDocumentView, "getMany" | "exists" | "get">;
  relations: Pick<IDocumentIndexer, "hasRelationship">;
}

/** How often every document of ours is looked at again. */
export const SWEEP_EVERY = 10 * 60_000;

export interface Patience {
  sweepEvery: number;
  /** Between the tries of one lookup. */
  waits: readonly number[];
  /** Until a sweep that failed is tried again, and twice as long each time. */
  soon: number;
  /** After which a query counts as failed. */
  limit: number;
  /** Until a start that failed is tried again: twice as long each time, */
  first: number;
  /** but never longer than this. */
  longest: number;
  /** How long a start may fail before that is said. */
  tellAfter: number;
}

export const PATIENCE: Patience = {
  sweepEvery: SWEEP_EVERY,
  waits: WAITS,
  soon: 5_000,
  limit: 30_000,
  first: 100,
  longest: 60_000,
  tellAfter: 60_000,
};

/**
 * The reactor can't find something, and doesn't say that it was deleted. That can
 * be so for a moment, for example while it reads its documents in again. So it
 * proves nothing, and nothing is erased for it.
 */
class Missing extends Error {
  override name = "Missing";
}

/** How many documents a sweep looks at before deliveries get their turn. */
const PORTION = 25;
/** So many failures in a row, and a sweep gives up: the database is gone. */
const GONE = 3;

const POST = Post.documentModel.global.id;
const PUBLICATION = Publication.documentModel.global.id;
/** Anything else isn't the id of a document, and is kept out of the database. */
const ID = /^[\w-]{1,100}$/;

/** Whether the stored row says what the new one would. */
const says = (stored: object | undefined, row: object) =>
  stored !== undefined &&
  Object.entries(row).every(
    ([column, value]) => (stored as Record<string, unknown>)[column] === value,
  );

/** Whether the drive's log says that the document was taken out of it. */
async function wasRemoved(id: string, driveId: string): Promise<boolean> {
  try {
    return (await linkIn(id, driveId)) === "removed";
  } catch {
    return false;
  }
}

/** The rooms hear of what is done past the API, too, such as a deletion. */
function tellRooms(operations: OperationWithContext[]): void {
  for (const { operation, context } of operations) {
    const { action, index } = operation;
    if (action.type === "DELETE_DOCUMENT" || action.type === "PURGE_DOCUMENT") {
      const { documentId } = Object(action.input) as { documentId?: string };
      heardOf(documentId ?? context.documentId, null);
    } else if (context.scope === "global") {
      heardOf(context.documentId, index + 1);
    }
  }
}

/**
 * Keeps one row for every post and publication that the API has made. It never
 * reads what an operation says of a document, only which document to look at
 * again, and then writes what is there now. So operations may arrive again, late
 * or in any order.
 *
 * It never fails a delivery: the host would stop the processor for good. What
 * it couldn't look at, or looked at too early, a sweep makes good. A sweep goes
 * over everything of ours, at the start and then every `SWEEP_EVERY`.
 */
export class PostIndex extends RelationalDbProcessor<DB> {
  /** One thing at a time: deliveries, and portions of a sweep. */
  private work: Promise<unknown> = Promise.resolve();
  private closed = false;
  /** Whether the tables are there. */
  private ready = false;
  private takeBack?: () => void;
  /** What `lookAgain` was called for and hasn't been looked at yet. */
  private readonly toLookAt = new Set<string>();
  /** Called once if the drive turns out not to be the API's own. */
  onRefused?: () => void;
  /** Whether a sweep was asked for while one ran. */
  private asked = false;
  private timer?: { at: number; handle: NodeJS.Timeout };
  private sweeping?: Promise<void>;
  private failedSweeps = 0;
  /** What is missing, with how often it was looked for, and the next time. */
  private readonly missing = new Map<
    string,
    { tries: number; timer?: NodeJS.Timeout }
  >();
  /** Whether this is the noted drive's processor, once that can be told. */
  private chosen?: boolean;
  private readonly patience: Patience;

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    readonly drive: string,
    private readonly reactor: Reactor,
    patience: Partial<Patience> = {},
  ) {
    super(namespace, filter, relationalDb, drive);
    this.patience = { ...PATIENCE, ...patience };
  }

  /**
   * Calls `open` until it works: it says whether the drive is the API's own,
   * after it has handed the tables to `use` and run `initAndUpgrade`. What
   * arrives before is left to the first sweep, which finds it by the marks.
   */
  async start(open: () => Promise<boolean>): Promise<void> {
    const { first, longest, tellAfter } = this.patience;
    const began = Date.now();
    let told = false;
    for (let wait = first; !this.isClosed();) {
      try {
        if (!(await open())) this.letGo();
        return;
      } catch (error) {
        sayOnce("The index couldn't start", error);
        if (!told && Date.now() - began >= tellAfter) {
          told = true;
          logFailure("The index hasn't started, and goes on trying", error);
        }
        await sleep(wait);
        wait = Math.min(wait * 2, longest);
      }
    }
  }

  /** The tables to work on, once they can be opened. */
  use(store: IRelationalDb<DB>): void {
    this.relationalDb = store;
  }

  /** Whether it has stopped, or never was to work. */
  isDormant(): boolean {
    return this.closed;
  }

  onOperations(operations: OperationWithContext[]): Promise<void> {
    tellRooms(operations);
    if (!this.ready) return Promise.resolve();
    return this.inTurn(async () => {
      if (!(await this.isChosen())) return;
      const changed = new Set<string>();
      for (const { operation, context } of operations) {
        const { type } = operation.action;
        const input = (operation.action.input ?? {}) as {
          documentId?: string;
          targetId?: string;
        };
        if (type === "DELETE_DOCUMENT" || type === "PURGE_DOCUMENT") {
          // Looked up like any change: what the input names may still be there.
          changed.add(input.documentId ?? context.documentId);
        } else if (
          type === "ADD_RELATIONSHIP" ||
          type === "REMOVE_RELATIONSHIP"
        ) {
          // Its place in a drive is part of what makes a document ours.
          if (input.targetId) changed.add(input.targetId);
        } else if (
          context.documentType === POST ||
          context.documentType === PUBLICATION
        ) {
          changed.add(context.documentId);
        }
      }
      // Once one has used up its tries, the rest get one each.
      let waits = this.patience.waits;
      for (const id of changed) {
        if (!(await this.lookAt(id, waits))) waits = [];
      }
    });
  }

  async onDisconnect(): Promise<void> {
    this.letGo();
    await this.work;
    await this.sweeping;
  }

  /** One namespace, whichever drive the processor is for. */
  static override getNamespace(_driveId: string): string {
    return "masthead_post_index";
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
    this.ready = true;
    // Closed while it was opening: nothing would ever take this back.
    if (this.isClosed()) return;
    this.takeBack ??= shareLookAgain((id) => this.lookAgain(id));
    // Until the API has handed over the permission tables, nothing can be told
    // to be ours. Not waited for: the Switchboard loads processors first.
    void isIntroduced().then(() => this.sweep());
  }

  /** As after an operation, for the API: see `lookAgain` in the queries. */
  private lookAgain(id: string): void {
    // One look after the last call does for all the calls before it.
    if (this.isClosed() || this.toLookAt.has(id)) return;
    this.toLookAt.add(id);
    void this.inTurn(async () => {
      this.toLookAt.delete(id);
      if (this.isClosed() || !(await this.isChosen())) return;
      await this.lookAt(id, this.patience.waits);
    }).catch((error: unknown) => sayOnce("The index couldn't look", error));
  }

  /**
   * Looks again at every document that has the API's mark, has a row or waits,
   * and writes what differs. Deliveries go between its portions. While one runs,
   * a second call gets the same one.
   */
  sweep(): Promise<void> {
    if (!this.ready) return Promise.resolve();
    if (!this.sweeping) this.clearTimer();
    this.sweeping ??= this.sweepNow()
      .then((isDone) => {
        this.failedSweeps = isDone ? 0 : this.failedSweeps + 1;
      })
      .catch((error: unknown) => {
        this.failedSweeps += 1;
        sayOnce("The index couldn't sweep", error);
      })
      .finally(() => {
        this.sweeping = undefined;
        const { soon, sweepEvery } = this.patience;
        // Also after a failure: what was asked for can't wait for the rest.
        const asked = this.asked;
        this.asked = false;
        if (asked) this.sweepIn(soon);
        else if (this.failedSweeps === 0) this.sweepIn(sweepEvery);
        else {
          this.sweepIn(
            Math.min(soon * 2 ** (this.failedSweeps - 1), sweepEvery),
          );
        }
      });
    return this.sweeping;
  }

  /** Whether everything could be looked at. */
  private async sweepNow(): Promise<boolean> {
    if (this.closed || !(await this.isChosen())) return true;
    const { permissions } = introduced();
    if (!permissions) return true;
    // In turn, so that whatever a delivery has noted is in the list.
    const { limit } = this.patience;
    const ids = await this.inTurn(() => within(this.everything(), limit));
    let failed = 0;
    let inARow = 0;
    for (let from = 0; from < ids.length; from += PORTION) {
      await this.inTurn(async () => {
        for (const id of ids.slice(from, from + PORTION)) {
          if (this.closed || inARow >= GONE) return;
          // Its own failures make the next one wait longer: nothing sooner.
          if (await this.lookAt(id, [], { isSwept: true })) {
            inARow = 0;
            await this.doneWith(id);
          } else {
            failed += 1;
            inARow += 1;
          }
        }
      });
      if (this.isClosed() || inARow >= GONE) return false;
    }
    if (failed > 0) return false;
    const ended = new Date().toISOString();
    await within(
      this.relationalDb
        .insertInto("notes")
        .values({ name: "last-sweep", value: ended })
        .onConflict((oc) => oc.column("name").doUpdateSet({ value: ended }))
        .execute(),
      limit,
    );
    return true;
  }

  /** The ids that a sweep goes over. */
  private async everything(): Promise<string[]> {
    const { permissions, host: { key } = { key: "" } } = introduced();
    const own = key.toLowerCase();
    const marked = await permissions!.getUserDocuments(key);
    const db = this.relationalDb;
    const ids = new Set(
      marked
        .filter(({ grantedBy }) => grantedBy === own)
        .map(({ documentId }) => documentId),
    );
    for (const table of [
      "posts",
      "publications",
      "unplaced",
      "again",
      "missing",
    ] as const) {
      const rows = await db.selectFrom(table).select("id").execute();
      for (const { id } of rows) ids.add(id);
    }
    return [...ids];
  }

  /** Takes an id that was looked at off the lists of those that wait. */
  private async doneWith(id: string): Promise<void> {
    try {
      const isFound = !this.missing.has(id);
      const lists = ["unplaced", "again", ...(isFound ? ["missing"] : [])];
      for (const table of lists as ("unplaced" | "again" | "missing")[]) {
        await within(
          this.relationalDb.deleteFrom(table).where("id", "=", id).execute(),
          this.patience.limit,
        );
      }
    } catch (error) {
      // It is looked at once more, which changes nothing.
      sayOnce("The index couldn't tidy up", error);
    }
  }

  /** Asked anew after each wait: it can change in between. */
  private isClosed(): boolean {
    return this.closed;
  }

  private clearTimer(): void {
    clearTimeout(this.timer?.handle);
    this.timer = undefined;
  }

  private sweepIn(ms: number): void {
    // The one that runs has made its list: another one follows it.
    if (this.sweeping) {
      this.asked = true;
      return;
    }
    const at = Date.now() + ms;
    if (this.closed || (this.timer && this.timer.at <= at)) return;
    this.clearTimer();
    const handle = setTimeout(() => {
      this.timer = undefined;
      void this.sweep();
    }, ms);
    handle.unref();
    this.timer = { at, handle };
  }

  private letGo(): void {
    this.closed = true;
    this.takeBack?.();
    this.takeBack = undefined;
    this.clearTimer();
    for (const { timer } of this.missing.values()) clearTimeout(timer);
  }

  /**
   * Whether this processor is to work. Another drive can look exactly like the
   * API's own; once the API has said which one that is, only its processor does.
   */
  private async isChosen(): Promise<boolean> {
    if (this.chosen === undefined && introduced().permissions) {
      try {
        const noted = await within(
          notedDrive(this.relationalDb),
          this.patience.limit,
        );
        if (noted !== undefined) this.chosen = noted === this.drive;
      } catch (error) {
        sayOnce("The index couldn't tell its drive", error);
      }
      if (this.chosen === false) {
        this.letGo();
        this.onRefused?.();
      }
    }
    return this.chosen ?? true;
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const next = this.work.then(task);
    // The next one runs whatever came of this one.
    this.work = next.catch(() => {});
    return next;
  }

  /**
   * Looks at one document, and again if that fails. If it goes on failing, the
   * id is noted and a sweep is due: that one is in memory, should even the note
   * be impossible to write.
   *
   * What is missing isn't a failure of the index. It is noted since when, and
   * looked for by itself, so it holds up nothing else.
   */
  private async lookAt(
    id: string,
    waits: readonly number[],
    { isSwept = false } = {},
  ): Promise<boolean> {
    // Ids come from whatever a sender wrote, and go into the database.
    if (typeof id !== "string" || !ID.test(id)) return true;
    try {
      await patiently(() => this.refreshInTime(id), waits);
      await this.isFound(id);
      return true;
    } catch (error) {
      if (error instanceof Missing && (await this.isMissing(id))) return true;
      sayOnce("The index couldn't look at a document", error);
      try {
        await within(
          this.relationalDb
            .insertInto("again")
            .values({ id })
            .onConflict((oc) => oc.doNothing())
            .execute(),
          this.patience.limit,
        );
      } catch (noting) {
        sayOnce("The index couldn't note a document", noting);
      }
      if (!isSwept) this.sweepIn(this.patience.soon);
      return false;
    }
  }

  /** Notes since when it is missing, and looks for it again. */
  private async isMissing(id: string): Promise<boolean> {
    const { tries = 0, timer } = this.missing.get(id) ?? {};
    clearTimeout(timer);
    try {
      const known = await this.publicationOf(id);
      await within(
        this.relationalDb
          .insertInto("missing")
          .values({
            ...{ id, publication_id: known ?? null },
            since: new Date().toISOString(),
          })
          .onConflict((oc) => oc.doNothing())
          .execute(),
        this.patience.limit,
      );
    } catch (error) {
      sayOnce("The index couldn't note what is missing", error);
      return false;
    }
    if (tries === 0) {
      logFailure(
        `Document ${id}`,
        "the reactor can't find it or its place, and doesn't say that it was deleted. Masthead keeps looking for it",
      );
    }
    if (this.isClosed()) return true;
    const { soon, sweepEvery } = this.patience;
    const again = setTimeout(
      () => this.lookAgain(id),
      Math.min(soon * 2 ** tries, sweepEvery),
    );
    again.unref();
    this.missing.set(id, { tries: tries + 1, timer: again });
    return true;
  }

  private async isFound(id: string): Promise<void> {
    const before = this.missing.get(id);
    if (!before) return;
    clearTimeout(before.timer);
    await within(
      this.relationalDb.deleteFrom("missing").where("id", "=", id).execute(),
      this.patience.limit,
    );
    this.missing.delete(id);
  }

  /** As far as the index knows. */
  private async publicationOf(id: string): Promise<string | undefined> {
    const db = this.relationalDb;
    const post = await db
      .selectFrom("posts")
      .select("publication_id")
      .where("id", "=", id)
      .executeTakeFirst();
    if (post) return post.publication_id;
    const own = await db
      .selectFrom("publications")
      .select("id")
      .where("id", "=", id)
      .executeTakeFirst();
    return own?.id;
  }

  /**
   * `refresh`, within the limit. One that ran out of time goes on, and may
   * write what it read long ago: then the document is looked at once more. If it
   * wrote nothing, there is nothing to put right, and a document that is always
   * too slow would keep the index busy for good.
   */
  private async refreshInTime(id: string): Promise<void> {
    const task = this.refresh(id);
    try {
      await within(task, this.patience.limit);
    } catch (error) {
      if (error instanceof TooLate) {
        void task.then(
          (hasWritten) => {
            if (hasWritten) this.lookAgain(id);
          },
          () => {},
        );
      }
      throw error;
    }
  }

  /** Writes what there is now to say of a document, and whether it had to. */
  private async refresh(id: string): Promise<boolean> {
    // Nothing can be told yet, so nothing is loaded or taken away: whoever it
    // was may have sent a big document. The sweep looks, and at the mark first.
    if (!introduced().permissions) {
      await this.relationalDb
        .insertInto("unplaced")
        .values({ id })
        .onConflict((oc) => oc.doNothing())
        .execute();
      return false;
    }
    // The mark first: a stranger's document isn't even read.
    if (!(await isMarked(id))) return this.removeRow(id);
    // Nothing comes back for a document that is deleted or was never there.
    const found = await this.reactor.documents.getMany<PHDocument>([id], {
      scopes: ["global"],
    });
    const document = found.at(0);
    if (!document) {
      await this.requireGone(id);
      return this.removeGone(id);
    }
    const type = document.header.documentType;
    if (type !== POST && type !== PUBLICATION) return false;
    // Anybody can name our drive. Only the API can put a marked document in it.
    const driveId = madeFor(document);
    if (typeof driveId !== "string" || !ID.test(driveId)) {
      return this.removeRow(id);
    }
    if (!(await this.isThere(driveId))) {
      await this.requireGone(driveId);
      return this.removeRow(id);
    }
    if (
      !(await this.reactor.relations.hasRelationship(driveId, id, ["child"]))
    ) {
      // Without a row it never had a place that the index knows of.
      if ((await this.publicationOf(id)) === undefined) return false;
      if (!(await wasRemoved(id, driveId))) throw new Missing(id);
      return this.removeRow(id);
    }
    // Ours, so its state is what the model says.
    if (type === POST) {
      const row = postRow(document as DocumentOf<typeof Post>);
      return row ? this.write("posts", row) : false;
    }
    const row = publicationRow(document as DocumentOf<typeof Publication>);
    return row ? this.write("publications", row) : false;
  }

  /** Whether the document is there, and not deleted. */
  private async isThere(id: string): Promise<boolean> {
    const [there] = await this.reactor.documents.exists(
      [id],
      "LiveOnly" as DocumentExistence,
    );
    return there;
  }

  /** Refuses unless the reactor says that the document is deleted. */
  private async requireGone(id: string): Promise<void> {
    const { documents } = this.reactor;
    try {
      const { state } = await documents.get(id, { scopes: ["document"] });
      if (state.document.isDeleted === true) return;
    } catch {
      // Then its log has to say that there never was one.
      const [isTaken] = await documents.exists(
        [id],
        "IncludingDeleted" as DocumentExistence,
      );
      if (!isTaken) return;
    }
    throw new Missing(id);
  }

  private async write(
    ...[table, row]:
      | ["posts", Insertable<PostsTable>]
      | ["publications", Insertable<PublicationsTable>]
  ): Promise<boolean> {
    const db = this.relationalDb;
    const stored = await db
      .selectFrom(table)
      .selectAll()
      .where("id", "=", row.id)
      .executeTakeFirst();
    if (says(stored, row)) return false;
    await db
      .insertInto(table)
      .values(row)
      .onConflict((oc) => oc.column("id").doUpdateSet(row))
      .execute();
    return true;
  }

  /** Erases a document's row. Writes nothing if it has none. */
  private async removeRow(id: string): Promise<boolean> {
    const db = this.relationalDb;
    const found = await db
      .selectFrom("posts")
      .select("id")
      .where("id", "=", id)
      .union(db.selectFrom("publications").select("id").where("id", "=", id))
      .executeTakeFirst();
    if (!found) return false;
    await db.deleteFrom("posts").where("id", "=", id).execute();
    await db.deleteFrom("publications").where("id", "=", id).execute();
    return true;
  }

  /** Erases what a document that is gone has left, as a drive's rows too. */
  private async removeGone(id: string): Promise<boolean> {
    let removed = 0;
    for (const table of ["posts", "publications"] as const) {
      const rows = await this.relationalDb
        .deleteFrom(table)
        .where((eb) => eb.or([eb("id", "=", id), eb("drive_id", "=", id)]))
        .returning("id")
        .execute();
      removed += rows.length;
    }
    return removed > 0;
  }
}

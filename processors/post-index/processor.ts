import type { IDocumentIndexer, IDocumentView } from "@powerhousedao/reactor";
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
import { Post } from "../../document-models/post/index.js";
import { Publication } from "../../document-models/publication/index.js";
import { logFailure } from "../../subgraphs/masthead-api/errors.js";
import {
  isMarked,
  madeFor,
} from "../../subgraphs/masthead-api/permissions/create.js";
import {
  introduced,
  isIntroduced,
} from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { up } from "./migrations.js";
import { postRow, publicationRow } from "./rows.js";
import type { DB } from "./schema.js";

/** What the processor looks up in the reactor, past anybody's permissions. */
export interface Reactor {
  documents: Pick<IDocumentView, "getMany">;
  relations: Pick<IDocumentIndexer, "hasRelationship">;
}

const POST = Post.documentModel.global.id;
const PUBLICATION = Publication.documentModel.global.id;
/** Anything else isn't the id of a document, and is kept out of the database. */
const ID = /^[\w-]{1,100}$/;

/**
 * Keeps one row for every post and publication that the API has made. It never
 * reads what an operation says of a document, only which document to look at
 * again, and then writes what is there now. So operations may arrive again, late
 * or in any order.
 */
export class PostIndex extends RelationalDbProcessor<DB> {
  /** One thing at a time: deliveries, and catching up. */
  private work: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    driveId: string,
    private readonly reactor: Reactor,
  ) {
    super(namespace, filter, relationalDb, driveId);
  }

  onOperations(operations: OperationWithContext[]): Promise<void> {
    return this.inTurn(async () => {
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
      for (const id of changed) await this.refresh(id);
    });
  }

  async onDisconnect(): Promise<void> {
    this.closed = true;
    await this.work.catch(() => {});
  }

  /** One namespace, whichever drive the processor is for. */
  static override getNamespace(_driveId: string): string {
    return "masthead_post_index";
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
    // Until the API has handed over the permission tables, nothing can be told
    // to be ours. Not waited for: the Switchboard loads processors first.
    void isIntroduced()
      .then(() => this.catchUp())
      .catch((error: unknown) => logFailure("The index is behind", error));
  }

  private inTurn(task: () => Promise<void>): Promise<void> {
    const next = this.work.catch(() => {}).then(task);
    this.work = next;
    return next;
  }

  /**
   * Looks again at what is waiting, one at a time: anybody can make this list
   * long, and deliveries go between.
   */
  private async catchUp(): Promise<void> {
    const waiting = await this.relationalDb
      .selectFrom("unplaced")
      .select("id")
      .execute();
    for (const { id } of waiting) {
      await this.inTurn(async () => {
        if (!this.closed) await this.refresh(id);
      });
    }
  }

  /** Writes what there is now to say of a document. */
  private async refresh(id: string): Promise<void> {
    // Ids come from whatever a sender wrote, and go into the database.
    if (typeof id !== "string" || !ID.test(id)) return;
    // Nothing comes back for a document that is deleted or was never there.
    const found = await this.reactor.documents.getMany<PHDocument>([id]);
    const document = found.at(0);
    if (!document) return this.forget(id);
    const type = document.header.documentType;
    if (type !== POST && type !== PUBLICATION) return;
    const driveId = madeFor(document);
    if (typeof driveId !== "string" || !ID.test(driveId)) {
      return this.forget(id);
    }
    // Anybody can make a document that names our drive or publication. Only the
    // API can put one in our drive with its mark on it, and it marks first.
    const { permissions } = introduced();
    if (
      !permissions ||
      !(await this.reactor.relations.hasRelationship(driveId, id, ["child"]))
    ) {
      await this.forget(id);
      await this.relationalDb
        .insertInto("unplaced")
        .values({ id })
        .onConflict((oc) => oc.doNothing())
        .execute();
      return;
    }
    if (!(await isMarked(id))) return this.forget(id);

    // Ours, so its state is what the model says.
    if (type === POST) {
      const row = postRow(document as DocumentOf<typeof Post>);
      if (!row) return;
      await this.relationalDb
        .insertInto("posts")
        .values(row)
        .onConflict((oc) => oc.column("id").doUpdateSet(row))
        .execute();
    } else {
      const row = publicationRow(document as DocumentOf<typeof Publication>);
      if (!row) return;
      await this.relationalDb
        .insertInto("publications")
        .values(row)
        .onConflict((oc) => oc.column("id").doUpdateSet(row))
        .execute();
    }
    await this.relationalDb
      .deleteFrom("unplaced")
      .where("id", "=", id)
      .execute();
  }

  /** Erases a document's rows, and those of what was in a deleted drive. */
  private async forget(id: string): Promise<void> {
    const db = this.relationalDb;
    await db
      .deleteFrom("posts")
      .where((eb) => eb.or([eb("id", "=", id), eb("drive_id", "=", id)]))
      .execute();
    await db
      .deleteFrom("publications")
      .where((eb) => eb.or([eb("id", "=", id), eb("drive_id", "=", id)]))
      .execute();
    await db.deleteFrom("unplaced").where("id", "=", id).execute();
  }
}

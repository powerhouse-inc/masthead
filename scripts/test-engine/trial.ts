/**
 * Goes into the copy that `pnpm test:engine` runs, and nowhere else. It uses the
 * engine as the publisher does: from a timer, with no request and nobody signed
 * in. What to do arrives as files, and the results leave as files.
 */
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { randomBytes } from "node:crypto";
import {
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { Publication } from "../../document-models/publication/index.js";
import type { PublishInput } from "../../integrations/types.js";
import { sealOf, type Sealed } from "../../pieces/shared/seal.js";
import {
  allWorkflows,
  findDocument,
} from "../../subgraphs/masthead-api/engine/documents.js";
import { nameForReaders } from "../../subgraphs/masthead-api/blog/files.js";
import { blogTables } from "../../subgraphs/masthead-api/blog/tables.js";
import { publishingTables } from "../../subgraphs/masthead-api/publishing/tables.js";
import { createEngine } from "../../subgraphs/masthead-api/engine/engine.js";
import { tell } from "../../subgraphs/masthead-api/engine/runtime.js";
import {
  relationalSealKeys,
  sealKeys,
  setSealKeys,
} from "../../subgraphs/masthead-api/engine/seal-store.js";
import {
  relationalTries,
  setTries,
} from "../../subgraphs/masthead-api/engine/tries.js";
import { payloadOf } from "../../subgraphs/masthead-api/engine/workflows.js";
import {
  serverOperations,
  type Policy,
} from "../../subgraphs/masthead-api/permissions/policy.js";
import { switchboard } from "../../subgraphs/masthead-api/permissions/switchboard.js";
import type { Copy } from "../../subgraphs/masthead-api/publishing/copies.js";
import { ledgerOf } from "../../subgraphs/masthead-api/publishing/runtime.js";

interface Order {
  what:
    | "send"
    | "outcome"
    | "pins"
    | "ids"
    | "loseKey"
    | "loseChannel"
    | "post"
    | "manyArticles"
    | "copiedPicture"
    | "sealed"
    | "fireWithSealOf";
  channelId: string;
  deliveryId: string;
  input: Omit<PublishInput, "deliveryId">;
  since: string;
  /** For `post` and `sealed`, and for `manyArticles` the one to copy, and how often. */
  postId: string;
  count: number;
  /** For `loseChannel`. */
  publicationId: string;
  /** For `fireWithSealOf`: how old the seal is. */
  minutes: number;
}

export class EngineTrialSubgraph extends Subgraph {
  static override readonly subgraphName = "engine-trial";

  /** A subgraph has to have a query. */
  static override getSchema(
    schema: SchemaBuilder<EngineTrialSubgraph>,
  ): readonly SubgraphSchemaEntry<EngineTrialSubgraph>[] {
    return [
      schema.query("engineTrial", { type: ph.Boolean(), resolve: () => true }),
    ];
  }

  private readonly folder = process.env.MASTHEAD_TRIAL_FOLDER ?? "";
  private readonly engine = createEngine(this);

  override onSetup(): Promise<void> {
    setSealKeys(relationalSealKeys(this.relationalDb));
    setTries(relationalTries(this.relationalDb));
    setInterval(() => {
      for (const name of readdirSync(this.folder)) {
        if (!name.endsWith(".order.json")) continue;
        const file = `${this.folder}/${name}`;
        const order = JSON.parse(readFileSync(file, "utf8")) as Order;
        rmSync(file);
        this.carryOut(order).then(
          (result) => this.answer(file, { result }),
          (error: Error) => this.answer(file, { error: error.name }),
        );
      }
    }, 100);
    return Promise.resolve();
  }

  private answer(file: string, answer: object) {
    // In one step, so that nobody reads half of it.
    writeFileSync(`${file}.tmp`, JSON.stringify(answer));
    renameSync(`${file}.tmp`, file.replace(".order.", ".answer."));
  }

  /** As if so many more had gone out in the years before, each of 8 KB. */
  private async copyArticle(postId: string, count: number): Promise<void> {
    const ledger = await publishingTables(this.relationalDb);
    const blog = await blogTables(this.relationalDb);
    const of = "post_id";
    const [sealed, row, article] = await Promise.all([
      ledger
        .selectFrom("sealed")
        .selectAll()
        .where(of, "=", postId)
        .where("channel_id", "=", "blog")
        .orderBy("number", "desc")
        .executeTakeFirstOrThrow(),
      ledger
        .selectFrom("deliveries")
        .selectAll()
        .where(of, "=", postId)
        .where("channel_id", "=", "blog")
        .executeTakeFirstOrThrow(),
      blog
        .selectFrom("articles")
        .selectAll()
        .where(of, "=", postId)
        .executeTakeFirstOrThrow(),
    ]);
    const text = `<p>${"The first proof came back at seven, still damp. ".repeat(6)}</p>`;
    for (let from = 1; from <= count; from += 100) {
      const part = Array.from({ length: 100 }, (_, i) => {
        const n = from + i;
        const out_at = new Date(Date.parse(article.out_at) - n * 3_600_000);
        const { title } = JSON.parse(sealed.copy) as { title: string };
        const renamed = sealed.copy.replaceAll(title, `Old news ${n}`);
        const copy = {
          ...(JSON.parse(renamed) as object),
          html: text.repeat(28),
        };
        return {
          post_id: `old-${n}`,
          copy_id: crypto.randomUUID(),
          copy: JSON.stringify(copy),
          slug: `old-news-${n}`,
          tags: JSON.stringify([`year-${n % 40}`, "news"]),
          out_at: out_at.toISOString(),
        };
      });
      await ledger
        .insertInto("sealed")
        .values(
          part.map(({ post_id, copy_id, copy }) => ({
            ...{ ...sealed, id: copy_id, post_id, copy },
          })),
        )
        .execute();
      await ledger
        .insertInto("deliveries")
        .values(
          part.map(({ post_id, copy_id }) => ({
            ...{ ...row, post_id, copy_id, delivery_id: crypto.randomUUID() },
          })),
        )
        .execute();
      await blog
        .insertInto("articles")
        .values(
          part.map(({ copy: _, ...rest }) => ({
            ...article,
            ...rest,
            changed_at: rest.out_at,
          })),
        )
        .execute();
    }
  }

  /** Gives an article a picture from another server, of so many bytes. */
  private async addPicture(post_id: string, bytes: number): Promise<string> {
    const ledger = await publishingTables(this.relationalDb);
    const blog = await blogTables(this.relationalDb);
    const file = `${randomBytes(18).toString("base64url")}.png`;
    const source = "src:https://elsewhere.example/large.png";
    await ledger
      .insertInto("media")
      .values({
        ...{ name: file, post_id, source, mime_type: "image/png", bytes },
        ...{ width: 4, height: 4, problem: null, at: new Date().toISOString() },
        data: randomBytes(bytes).toString("base64"),
      })
      .execute();
    const { copy } = await ledger
      .selectFrom("sealed")
      .select("copy")
      .where("post_id", "=", post_id)
      .executeTakeFirstOrThrow();
    const images = [{ source, shown: "large.png", name: file }];
    await ledger
      .updateTable("sealed")
      .set({
        copy: JSON.stringify({ ...(JSON.parse(copy) as object), images }),
      })
      .where("post_id", "=", post_id)
      .execute();
    const name = nameForReaders(file);
    await blog.insertInto("files").values({ name, post_id, file }).execute();
    return name;
  }

  private async carryOut(order: Order): Promise<unknown> {
    const { channelId, deliveryId, input, since } = order;
    switch (order.what) {
      case "send":
        return this.engine.send(channelId, deliveryId, input);
      case "outcome":
        return this.engine.outcome(channelId, deliveryId, new Date(since));
      case "pins":
        return (await allWorkflows()).map(({ state }) => ({
          channelId: state.global.channelId,
          version: state.global.published?.steps[0].pieceVersion,
          operations: serverOperations(state.auth as unknown as Policy),
        }));
      case "ids": {
        const workflow = await findDocument("workflow", channelId);
        const connection = await findDocument("connection", channelId);
        return {
          workflowId: workflow?.header.id,
          connectionId: connection?.header.id,
          driveId: workflow?.state.global.driveId,
        };
      }
      case "post":
        return (await switchboard().client.read.get(order.postId)).state;
      case "manyArticles":
        return this.copyArticle(order.postId, order.count);
      case "copiedPicture":
        return this.addPicture(order.postId, order.count);
      case "sealed": {
        // What the place gets, with the content of the images in its text.
        const ledger = ledgerOf(this);
        const [newest] = (await ledger.copiesOf(order.postId, 1)).filter(
          ({ channel_id }) => channel_id === channelId,
        );
        const { markdown, images } = JSON.parse(newest.copy) as Copy;
        const files = await Promise.all(
          images.map(({ name }) => ledger.file(name ?? "")),
        );
        return { markdown, images: files.map((file) => file?.data) };
      }
      case "loseKey":
        return sealKeys().remove(channelId);
      case "loseChannel": {
        // As a version of Masthead did that only removed it.
        const { write } = switchboard().client;
        const { removeChannel } = Publication.actions;
        const handle = await write.execute(order.publicationId, "main", [
          removeChannel({ id: channelId }),
        ]);
        return (await handle.readable).job.result?.allApplied;
      }
      case "fireWithSealOf": {
        const workflow = await findDocument("workflow", channelId);
        const connectionId = workflow?.state.global.steps[0].connectionId ?? "";
        const key = (await sealKeys().get(channelId)) ?? "";
        const payload = payloadOf({ ...input, deliveryId });
        const issuedAt = Date.now() - order.minutes * 60_000;
        const seal = sealOf(key, connectionId, payload as Sealed, issuedAt);
        return tell(this, "fire", {
          workflowId: workflow?.header.id,
          payload: { ...payload, sealConnectionId: connectionId, seal },
        });
      }
    }
  }
}

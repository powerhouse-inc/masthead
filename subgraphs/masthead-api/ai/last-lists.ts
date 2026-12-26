/**
 * What the last list of each kind of models said, kept in a table. Pages show
 * it: they are open all the time, and may not have anybody outside asked for it.
 */
import type { AiDeps, Environment } from "./deps.js";
import type { ModelOf } from "./max-price.js";
import type { Loaded } from "./model-lists.js";
import { serviceFrom } from "./service.js";
import type { Kind } from "./tables.js";

/** What people are told of a model. */
export type NamedModel = Pick<ModelOf<Kind>, "id" | "name" | "providerMayKeep">;
export type LastList = Loaded<NamedModel>;

export function createLastLists(
  { db, now }: Pick<AiDeps, "db" | "now">,
  env: Environment = process.env,
) {
  /** Another service has other models. */
  const service = () => serviceFrom(env).address;

  /** The last one, or undefined if there never was any. */
  async function read(kind: Kind): Promise<LastList | undefined> {
    const row = await db
      .selectFrom("last_lists")
      .select(["models", "is_whole"])
      .where("kind", "=", kind)
      .where("service", "=", service())
      .executeTakeFirst();
    return (
      row && {
        models: JSON.parse(row.models) as NamedModel[],
        isWhole: row.is_whole,
      }
    );
  }

  async function save(
    kind: Kind,
    { models, isWhole }: LastList,
  ): Promise<void> {
    // One with holes says less than the one before.
    if (!isWhole && (await read(kind))?.isWhole) return;
    const named = models.map(({ id, name, providerMayKeep }) => ({
      ...{ id, name, providerMayKeep },
    }));
    const row = {
      ...{ service: service(), models: JSON.stringify(named) },
      ...{ is_whole: isWhole, loaded_at: now().toISOString() },
    };
    await db
      .insertInto("last_lists")
      .values({ kind, ...row })
      .onConflict((conflict) => conflict.column("kind").doUpdateSet(row))
      .execute();
  }

  return { read, save };
}

export type LastLists = ReturnType<typeof createLastLists>;

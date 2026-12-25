import {
  runProcessorMigrations,
} from "@powerhousedao/shared/processors/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { up } from "../../../processors/post-index/migrations.js";
import { shareIndex } from "../../../processors/post-index/queries.js";
import type { DB } from "../../../processors/post-index/schema.js";
import { createDatabase } from "../../../processors/post-index/testing-database.js";
import { createTestApi, PEOPLE } from "../testing.js";
import { findPublication, type DriveId } from "./find.js";
import { introduced } from "./switchboard.js";

const database = createDatabase();
let store: Awaited<ReturnType<typeof database.createNamespace<DB>>>;

beforeAll(async () => {
  store = (await runProcessorMigrations(database, "find", up)) as never;
  shareIndex(store);
});

afterAll(() => database.destroy());

/** Two publications, and a way to see whether a search was needed. */
async function two() {
  const api = createTestApi();
  const one = await api.create(PEOPLE.admin);
  const other = await api.create(PEOPLE.editor, { name: "Other" });
  const search = vi.spyOn(introduced().client!.read, "find");
  const row = async (driveId: string, id: string) => {
    await store.deleteFrom("publications").execute();
    await store
      .insertInto("publications")
      .values({ id, drive_id: driveId, updated_at: "" })
      .execute();
  };
  const find = async () =>
    (await findPublication(one.driveId as DriveId))?.header.id;
  return { one, other, search, row, find };
}

describe("findPublication", () => {
  it("goes by the index where it can", async () => {
    const { one, search, row, find } = await two();
    await row(one.driveId, one.publicationId);

    expect(await find()).toBe(one.publicationId);
    expect(search).not.toHaveBeenCalled();
  });

  it("searches as before without a row", async () => {
    const { one, search, find } = await two();
    await store.deleteFrom("publications").execute();

    expect(await find()).toBe(one.publicationId);
    expect(search).toHaveBeenCalled();
  });

  it.each(["another publication", "nothing at all", "a drive"])(
    "doesn't believe a row that names %s",
    async (named) => {
      const { one, other, search, row, find } = await two();
      const id = {
        "another publication": other.publicationId,
        "nothing at all": "gone",
        "a drive": one.driveId,
      }[named]!;
      await row(one.driveId, id);

      expect(await find()).toBe(one.publicationId);
      expect(search).toHaveBeenCalled();
    },
  );

  it("searches if the index can't be read", async () => {
    const { one, find } = await two();
    shareIndex({
      selectFrom: () => {
        throw new Error("The database is gone");
      },
    });

    expect(await find()).toBe(one.publicationId);
    shareIndex(store);
  });
});

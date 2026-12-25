/** Which drive the index belongs to. */
import { remembered } from "../../subgraphs/masthead-api/permissions/create.js";
import { introduced } from "../../subgraphs/masthead-api/permissions/switchboard.js";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { isMissingTable, type Index } from "./queries.js";
import type { DB } from "./schema.js";

/** The name of the API's own drive, and what it is noted as: `systemDrive`. */
export const SYSTEM_DRIVE = "masthead-system";

const NOTE = "system-drive";

/** The note that the index keeps: the Switchboard's key, then the drive. */
async function kept(db: Index): Promise<string | undefined> {
  const found = await db
    .selectFrom("notes")
    .select("value")
    .where("name", "=", NOTE)
    .executeTakeFirst();
  const [key, drive] = found?.value.split(" ") ?? [];
  // With another key it was another Switchboard, as far as the API can tell.
  return key === introduced().host?.key ? drive : undefined;
}

/**
 * The drive that the API has noted as its own. The permission tables say so,
 * and what they say counts, also that there is none: the API makes a new drive
 * before it notes it. Before the API has handed them over, the index's own note
 * of the last time counts.
 */
export async function notedDrive(
  db: IRelationalDb<DB>,
): Promise<string | undefined> {
  if (!introduced().permissions) return kept(db);
  const noted = await remembered(SYSTEM_DRIVE);
  if (noted !== undefined) {
    const value = `${introduced().host?.key} ${noted}`;
    await db
      .insertInto("notes")
      .values({ name: NOTE, value })
      .onConflict((oc) => oc.column("name").doUpdateSet({ value }))
      .execute();
  }
  return noted;
}

/** The same without writing, also where there are no tables yet. */
export async function askNote(db: Index): Promise<string | undefined> {
  if (introduced().permissions) return remembered(SYSTEM_DRIVE);
  try {
    return await kept(db);
  } catch (error) {
    if (isMissingTable(error)) return undefined;
    throw error;
  }
}

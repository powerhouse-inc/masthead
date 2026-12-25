/** Which drive the index belongs to. */
import { remembered } from "../../subgraphs/masthead-api/permissions/create.js";
import { introduced } from "../../subgraphs/masthead-api/permissions/switchboard.js";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { DB } from "./schema.js";

/** The name of the API's own drive, and what it is noted as: `systemDrive`. */
export const SYSTEM_DRIVE = "masthead-system";

const NOTE = "system-drive";

/**
 * The drive that the API has noted as its own. The permission tables say so
 * once the API has handed them over, and the index keeps what they said, for
 * the next start. Undefined while neither knows.
 */
export async function notedDrive(
  db: IRelationalDb<DB>,
): Promise<string | undefined> {
  if (introduced().permissions) {
    const noted = await remembered(SYSTEM_DRIVE);
    if (noted !== undefined) {
      await db
        .insertInto("notes")
        .values({ name: NOTE, value: noted })
        .onConflict((oc) => oc.column("name").doUpdateSet({ value: noted }))
        .execute();
      return noted;
    }
  }
  const kept = await db
    .selectFrom("notes")
    .select("value")
    .where("name", "=", NOTE)
    .executeTakeFirst();
  return kept?.value;
}

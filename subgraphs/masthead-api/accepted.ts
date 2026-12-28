/**
 * The latest date on anything that the door has let in, for each publication.
 *
 * Whenever the reactor judges an action again, and in every other reactor that
 * gets it, the groups count as they were at the date on it. So the two must
 * never change places, or something that was let in is refused later:
 *
 * - What people send is dated after the last change of the groups. The door
 *   sees to that.
 * - A change of a group is dated after everything that the door has let in, by
 *   whomever: `afterAccepted`.
 *
 * It is in the API's own table, so it holds after a restart as well, also if
 * the clock was put back meanwhile. It only counts while the publication's lock
 * is held: the door shares it, and a change of a group has it alone.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { AHEAD_MS } from "./door-checks.js";
import type { Groups } from "./permissions/policy.js";
import { postTables, type PostTables } from "./post-tables.js";

/** Kept on `globalThis`, like the locks. */
const KEY = Symbol.for("masthead.accepted");
const holder = globalThis as { [KEY]?: IRelationalDb };

/** Says where the dates are kept. For the start, before anything changes. */
export function keepAcceptedIn(database: IRelationalDb): void {
  holder[KEY] = database;
}

/** The Switchboard's database, for whatever has no request to get it from. */
export function ownDatabase(): IRelationalDb {
  const relationalDb = holder[KEY];
  // A guess would let something be refused later that was let in.
  if (!relationalDb)
    throw new Error("Nobody has said where dates and addresses are kept");
  return relationalDb;
}

/** The API's own tables in it. */
export const ownTables = async (): Promise<PostTables> =>
  postTables({ relationalDb: ownDatabase() });

/** Notes the date of something before the reactor gets it. */
export async function noteAccepted(
  { admins }: Groups,
  date: number,
): Promise<void> {
  // No groups, so nothing is ever judged by their dates.
  if (!admins) return;
  const db = await ownTables();
  const latest = new Date(date).toISOString();
  await db
    .insertInto("accepted")
    .values({ group_id: admins, latest })
    .onConflict((conflict) =>
      conflict
        .column("group_id")
        .doUpdateSet({ latest })
        .where("accepted.latest", "<", latest),
    )
    .execute();
}

/**
 * The first date after all of it, once the clock has got there: a change that
 * is dated ahead would make everybody wait. Only if the server's clock was put
 * back does it still lie ahead.
 */
export async function afterAccepted({ admins }: Groups): Promise<number> {
  const db = await ownTables();
  const row = await db
    .selectFrom("accepted")
    .select("latest")
    .where("group_id", "=", admins)
    .executeTakeFirst();
  if (!row) return 0;
  const first = Date.parse(row.latest) + 1;
  const left = Math.min(first - Date.now(), AHEAD_MS);
  if (left > 0) await new Promise((go) => setTimeout(go, left));
  return first;
}

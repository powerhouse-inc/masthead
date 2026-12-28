/** What the palette offers of the AI while a post is open. */
import { can } from "../../../lib/roles.js";
import { aiDoor, TASKS } from "./ai-door.js";
import type { Command } from "./commands.js";
import type { PostDoc } from "./newsroom.js";
import type { Room } from "./room.js";

const LOCKED = new Set(["PUBLISHING", "PUBLISHED", "ARCHIVED"]);

/**
 * One line from the start, the others by their names. Whoever can't write in
 * the post, or nobody can any more, has only the check.
 */
export function aiCommandsFor({ id, state }: PostDoc, room: Room): Command[] {
  const isOwn = state.author?.id === room.me.id;
  const mayWrite =
    can(room.me.role, "editPost", isOwn) && !LOCKED.has(state.status);
  const all = TASKS.filter((task) => mayWrite || task.id === "check");
  return all.map((task) => ({
    key: `ai ${task.id}`,
    label: task.command,
    isExtra: task !== all[0],
    run: () => aiDoor.open(id, task.id),
  }));
}

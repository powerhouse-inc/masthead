/** The rooms of this Switchboard, and who gets into one. */
import type { BaseSubgraph, Context } from "@powerhousedao/reactor-api";
import {
  notAMember,
  publicationLock,
  requireCaller,
  requireDrive,
  requirePublication,
  settle,
} from "../access.js";
import { withShared } from "../locks.js";
import type { DriveId } from "../permissions/find.js";
import { writersWarning } from "../publications.js";
import { Room, type Actor } from "./copy.js";
import { listen, type Listener } from "./news.js";
import { beginRow, wakeRow } from "./rows.js";

/**
 * So long it counts that the drive is closed, and that nobody has changed the
 * publication past Masthead. Only whoever runs the Switchboard could, and who
 * may read is asked each time.
 */
const CHECKED_MS = 10_000;
/** A room that nobody has asked for that long goes. */
const IDLE_MS = 10 * 60_000;

interface Kept {
  room: Room;
  /** The last look at the drive, and what admins have to know of it. */
  checked?: { at: number; warning: Promise<string | null> };
}

const rooms = new Map<DriveId, Kept>();
/** What changes together right now, by drive. A room begins after it. */
const changing = new Map<DriveId, Promise<void>>();
let sweeper: NodeJS.Timeout | undefined;

/** Forgets all of them, as a restart does. */
export function forgetRooms(): void {
  rooms.clear();
  clearInterval(sweeper);
  sweeper = undefined;
}

function sweep(): void {
  for (const [driveId, { room }] of rooms) {
    if (Date.now() - room.usedAt > IDLE_MS) rooms.delete(driveId);
  }
  if (rooms.size > 0) return;
  clearInterval(sweeper);
  sweeper = undefined;
}

const listener: Listener = {
  before: wakeRow,
  after(id) {
    for (const { room } of rooms.values()) room.hear(id);
  },
  heard(id, revision) {
    for (const { room } of rooms.values()) {
      if (revision === null || !room.knows(id, revision)) room.hear(id);
    }
  },
  begun: (_driveId, publicationId, postId) => beginRow(publicationId, postId),
  made(driveId, postId) {
    rooms.get(driveId as DriveId)?.room.hearOfNew(postId);
  },
  async together(named, ids, task) {
    const driveId = named as DriveId;
    const { promise: over, resolve: end } = Promise.withResolvers<void>();
    // Before anything else: a room that begins now would read half of it, and
    // one that is about to begin waits.
    changing.set(driveId, over);
    let release: (() => void) | undefined;
    try {
      release = await rooms.get(driveId)?.room.hold(ids);
      return await task();
    } finally {
      release?.();
      if (changing.get(driveId) === over) changing.delete(driveId);
      end();
    }
  },
};
// The latest code counts, also after a reload.
listen(listener);

/** Whether the last look at the drive still counts. */
const isChecked = (kept: Kept | undefined, now: number): boolean =>
  !!kept?.checked && now - kept.checked.at < CHECKED_MS;

/** The room of a drive that the person may open, once its drive is in order. */
async function roomOf(
  driveId: DriveId,
  person: string,
  at: number,
): Promise<Kept> {
  const kept = rooms.get(driveId) ?? { room: new Room(driveId) };
  if (!isChecked(kept, at)) {
    const warning = requirePublication(driveId, person).then(() =>
      writersWarning(driveId),
    );
    const mine = { at, warning };
    kept.checked = mine;
    warning.catch(() => {
      if (kept.checked === mine) kept.checked = undefined;
    });
  }
  await kept.checked?.warning;
  // Only now is it known that there is a publication.
  if (!rooms.has(driveId)) {
    rooms.set(driveId, kept);
    sweeper ??= setInterval(sweep, IDLE_MS / 10).unref();
  }
  return rooms.get(driveId)!;
}

/** With all that has happened until now. */
async function ready(room: Room): Promise<void> {
  // One that has begun leaves out what changes right now. The others begin in
  // the very moment in which nothing does.
  while (!room.isLoaded && changing.has(room.driveId)) {
    await changing.get(room.driveId);
  }
  await room.catchUp();
}

export interface Inside {
  driveId: DriveId;
  room: Room;
  /** Who the person is at this moment, or undefined if they are out. */
  me: () => Actor | undefined;
  /** For admins: who else can change the drive. */
  warning: string | null;
}

/**
 * Lets a member in, once the room has all that has happened until now.
 *
 * In the middle of a change of their role somebody is in no group. So before
 * they are told that they aren't a member, it looks once more while nobody
 * changes the publication. Never call it while holding that lock.
 */
export async function enter(
  subgraph: BaseSubgraph,
  request: Context,
  named: string,
): Promise<Inside> {
  const person = requireCaller(request, "work on this publication");
  // Rooms go by the drive's id. It is still looked up before each new look at
  // the drive, or a deleted one would be refused as one that was tampered with.
  const now = Date.now();
  const isId = isChecked(rooms.get(named as DriveId), now);
  const driveId = await requireDrive(subgraph, request, named, isId);
  const { room, checked } = await roomOf(driveId, person, now);
  await settle(driveId);
  await ready(room);
  if (!room.memberOf(person)) {
    await withShared(publicationLock(driveId), async () => {
      room.hear(room.publication.header.id);
      await room.catchUp();
    });
  }
  if (!room.memberOf(person)) throw notAMember(request);
  return {
    ...{ driveId, room },
    me: () => room.memberOf(person),
    warning: (await checked?.warning) ?? null,
  };
}

/**
 * The room of a publication for the API itself, which has checked who asks
 * already. It may hold the publication's lock.
 */
export async function roomFor(driveId: DriveId): Promise<Room> {
  const kept = rooms.get(driveId) ?? { room: new Room(driveId) };
  rooms.set(driveId, kept);
  sweeper ??= setInterval(sweep, IDLE_MS / 10).unref();
  await ready(kept.room);
  return kept.room;
}

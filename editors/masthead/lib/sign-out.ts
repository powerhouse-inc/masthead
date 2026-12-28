/**
 * What the device or the tab keeps for a person, and for how long. The app
 * signs somebody out only after it has saved their words, or has asked. But
 * they can sign out elsewhere, such as in Connect, and then nothing can be
 * saved any more. So what isn't saved stays here for seven days, for this
 * person only: the app shows it to nobody else, offers it when they are back,
 * and deletes it after that.
 *
 * All of it is named here, so that one place knows it for every screen. What
 * belongs to the device stays, such as the switch for single letters.
 */
export const DAYS_KEPT = 7;
const KEPT = DAYS_KEPT * 24 * 3_600_000;

interface Owned {
  personId: string;
  /** The page that it belongs to, if it is one page's own. */
  page?: string;
}

const OWNERS: Record<string, (rest: string) => Owned> = {
  /** Unsaved words and half-written notes, of the Composer. */
  "masthead:words:": (rest) => {
    const [, personId = "", , page] = rest.split(":").map(decodeURIComponent);
    return { personId, page };
  },
  /** What is chosen and typed on New post, and what they used last. */
  "masthead:tray:": (rest) => ({ personId: afterPublication(rest) }),
  "masthead:made:": (rest) => ({ personId: afterPublication(rest) }),
  "masthead:no-address:": (rest) => ({ personId: afterPublication(rest) }),
  /** Which questions to the AI were asked, and which posts have a video. */
  "masthead:asked:": (rest) => ({ personId: afterPublication(rest) }),
  "masthead:videos:": (rest) => ({ personId: afterPublication(rest) }),
  "masthead:last-post:": (rest) => ({ personId: afterPublication(rest) }),
};
const afterPublication = (rest: string) => rest.slice(rest.indexOf(":") + 1);

function owned(storage: Storage): (Owned & { key: string })[] {
  const keys = Array.from({ length: storage.length }, (_, index) =>
    storage.key(index),
  );
  return keys.flatMap((key) => {
    const start = Object.keys(OWNERS).find((one) => key?.startsWith(one));
    if (!key || !start) return [];
    return { key, ...OWNERS[start](key.slice(start.length)) };
  });
}

/** Since when somebody is no longer signed in on this device. */
type Left = Record<string, number>;
const LEFT = "masthead:left";

function leftOn(storage: Storage): Left {
  try {
    return (JSON.parse(storage.getItem(LEFT) ?? "{}") as Left | null) ?? {};
  } catch {
    return {};
  }
}
function keepLeft(storage: Storage, left: Left) {
  try {
    if (Object.keys(left).length === 0) storage.removeItem(LEFT);
    else storage.setItem(LEFT, JSON.stringify(left));
  } catch {
    // It is full. Then the days begin when there is room for it.
  }
}

/** Somebody has signed out. */
export function personLeft(storage: Storage, personId: string, now: number) {
  const left = leftOn(storage);
  if (!(personId in left)) keepLeft(storage, { ...left, [personId]: now });
}

/**
 * Somebody is signed in. Deletes what people have left here for too long. For
 * those who went while the app wasn't open, the days begin now.
 */
export async function personIsHere(
  storage: Storage,
  personId: string,
  now: number,
  isAlive: (page: string) => Promise<boolean>,
) {
  const left = leftOn(storage);
  const all = owned(storage);
  for (const one of all) {
    if (one.personId === personId || one.personId in left) continue;
    left[one.personId] = now;
  }
  const isOver = (id: string) => id in left && now - left[id] > KEPT;
  for (const { key, personId: id, page } of all) {
    if (!isOver(id)) continue;
    if (page && (await isAlive(page))) continue;
    storage.removeItem(key);
  }
  const there = new Set(owned(storage).map((one) => one.personId));
  keepLeft(
    storage,
    Object.fromEntries(
      Object.entries(left).filter(([id]) => id !== personId && there.has(id)),
    ),
  );
}

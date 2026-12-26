/** A publication after its first year: some 200 posts, most of them out. */
import type { ReviewRules } from "../../../document-models/post/approval.js";
import type { ModuleOf } from "../../../lib/deliveries.js";
import { slotTimes } from "../../../lib/slots.js";
import type { MemoryNewsroom } from "../lib/memory-newsroom.js";
import type { StoredPost } from "../lib/memory-posts.js";
import type { PublicationState, Ready } from "../lib/newsroom.js";
import { HOUR, MINUTE } from "../lib/time.js";
import { buildPost, goesTo, steps } from "./build-post.js";

const { main, teaser } = goesTo;

const THINGS = [
  "A lamp that hums",
  "The chair with three legs",
  "Bread knives, and how to keep them",
  "What a fuse is for",
  "The clock from the ferry",
  "Two umbrellas make one",
  "A radio with a view",
  "Buttons, sorted by how they fail",
  "The iron that remembered",
  "Why the fridge sings at night",
  "One screw too many",
];
const PEOPLE = ["noor", "dario", "mika", "wren"];

export function busyPosts(
  { slots, timezone }: PublicationState,
  rules: ReviewRules,
  moduleOf: ModuleOf,
  now: number,
): StoredPost[] {
  const week = 7 * 24 * HOUR;
  const falls = slotTimes(
    slots,
    timezone ?? "UTC",
    new Date(now - 26 * week),
    new Date(now - 2 * week),
  );
  const out = falls.map(({ at, slotId }, index) => {
    const time = at.getTime();
    const before = (hours: number) => new Date(time - hours * HOUR);
    const slotAt = at.toISOString();
    const title = `${THINGS[index % THINGS.length]} (${index + 1})`;
    const author = PEOPLE[index % PEOPLE.length];
    const reviewer = author === "noor" ? "dario" : "noor";
    const slug = `old-${index}`;
    const sent = (channelId: string, minutes: number) =>
      steps.delivered(
        channelId,
        "SENT",
        new Date(time + minutes * MINUTE).toISOString(),
        { url: `https://${channelId}.example/${slug}` },
      );
    return buildPost(
      {
        id: slug,
        title,
        slug,
        author,
        at: before(90).toISOString(),
        body: "It came in on a Tuesday, and it left on a Tuesday.",
        destinations: [main("blog"), teaser("x", 30, "Read it: {link}")],
      },
      steps.slot(slotAt, "noor", before(80).toISOString(), slotId),
      steps.submitted(author, before(70).toISOString()),
      steps.approved(reviewer, before(60).toISOString(), rules),
      steps.started(slotAt, rules, moduleOf),
      sent("blog", 0),
      sent("x", 30),
    );
  });
  const ideas = Array.from({ length: 30 }, (_, index) =>
    buildPost({
      id: `spare-${index}`,
      title: `${THINGS[(index * 3) % THINGS.length]}, again (${index + 1})`,
      author: PEOPLE[index % PEOPLE.length],
      at: new Date(now - 200 * HOUR).toISOString(),
      status: index % 3 === 0 ? "DRAFT" : "IDEA",
      destinations: [main("blog"), teaser("bluesky", 24 * 60, "{link}")],
    }),
  );
  return [...out, ...ideas];
}

/**
 * The same newsroom, as a Switchboard with many posts hands it out: what went
 * out long ago comes only once somebody asks for it.
 */
export function withOlder(
  newsroom: MemoryNewsroom,
  since: number,
  delay: number,
): MemoryNewsroom {
  let last: { from: Ready; since: number; ready: Ready } | null = null;
  const listeners = new Set<() => void>();
  const isOld = ({ state }: Ready["posts"][number]) =>
    (state.status === "PUBLISHED" || state.status === "ARCHIVED") &&
    Date.parse(state.publishedAt ?? state.updatedAt ?? "") < since;
  const load = async (from: number) => {
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (!newsroom.snapshot().online) {
      const message = "You are offline, so nothing was loaded.";
      return { ok: false, error: { code: "OFFLINE", message } } as const;
    }
    since = Math.min(since, from);
    for (const listener of listeners) listener();
    return { ok: true, value: undefined } as const;
  };
  return {
    ...newsroom,
    snapshot() {
      const from = newsroom.snapshot();
      if (last?.from !== from || last.since !== since) {
        const posts = from.posts.filter((post) => !isOld(post));
        last = {
          from,
          since,
          ready: { ...from, posts, older: { since, load } },
        };
      }
      return last.ready;
    },
    subscribe(onChange) {
      listeners.add(onChange);
      const stop = newsroom.subscribe(onChange);
      return () => {
        listeners.delete(onChange);
        stop();
      };
    },
  };
}

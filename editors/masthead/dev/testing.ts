/** Rooms for tests, made from the sample, and answers with fake timers. */
import { vi } from "vitest";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import type { MemoryNewsroom } from "../lib/memory-newsroom.js";
import type { Answer } from "../lib/newsroom.js";
import { roomOf, type Room } from "../lib/room.js";
import { SAMPLE_NOW, sampleNewsroom, type Person } from "./sample.js";

/** What time it is in the sample. */
export const SAMPLE_AT = SAMPLE_NOW;

export function roomFor(me: Person) {
  const ready = sampleNewsroom({ me }).snapshot();
  const { posts } = ready;
  const post = (id: string) => {
    const found = posts.find((one) => one.id === id);
    if (!found) throw new Error(`The sample has no post ${id}.`);
    return found;
  };
  return { room: roomOf(ready), posts, post };
}

/** The room under other rules, with Kim and Lou as editors as well. */
export function roomWith(rules: Partial<ReviewRules>, me: Person): Room {
  const ready = sampleNewsroom({ me }).snapshot();
  const { state } = ready.publication;
  const more = ["Kim", "Lou"].map((name) => ({
    ...state.members[1],
    id: name.toLowerCase(),
    name,
  }));
  const publication = { ...state, members: [...state.members, ...more] };
  return roomOf({
    ...ready,
    rules: { ...ready.rules, ...rules },
    publication: { id: "p", state: publication },
  });
}

type Channel = Room["publication"]["channels"][number];

/** The room with one of its channels changed. */
export const withChannel = (
  from: Room,
  id: string,
  change: Partial<Channel>,
): Room => {
  const channels = from.publication.channels.map((channel) =>
    channel.id === id ? { ...channel, ...change } : channel,
  );
  const publication = { ...from.publication, channels };
  return roomOf({
    ...sampleNewsroom().snapshot(),
    me: from.me,
    rules: from.rules,
    publication: { id: "p", state: publication },
  });
};

/** The answer, after the time that the pretended server takes. */
export async function done<T>(
  answering: Promise<Answer<T>>,
): Promise<Answer<T>> {
  await vi.runAllTimersAsync();
  return answering;
}
export async function value<T>(answering: Promise<Answer<T>>): Promise<T> {
  const answer = await done(answering);
  if (!answer.ok) throw new Error(answer.error.message);
  return answer.value;
}
export async function refusal(answering: Promise<Answer<unknown>>) {
  const answer = await done(answering);
  if (answer.ok) throw new Error("It was allowed.");
  return answer.error;
}

/** Somebody at their desk: what they can do, and the posts as they are. */
export const atDesk = (room: MemoryNewsroom, me: Person = "noor") => {
  room.become(me);
  const { actions } = room.snapshot();
  const post = (id: string) =>
    room.snapshot().posts.find((candidate) => candidate.id === id)!;
  return { actions, post };
};

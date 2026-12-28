/** Lengths and problems of what is typed, no more often than they have to be. */
import { useEffect, useMemo, useState } from "react";
import { compose, type Problem } from "../../../../lib/compose.js";
import type { PostDoc } from "../../lib/newsroom.js";
import type { Room } from "../../lib/room.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { allProblems, problemsAt } from "./advice.js";
import type { DraftView } from "./draft.js";
import { lengthOf, type Length } from "./limits.js";
import { asTyped } from "./typed.js";

/** The value once it has stood still for a while. */
export function useSettled<T>(value: T, pause: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), pause);
    return () => clearTimeout(timer);
  }, [value, pause]);
  return settled;
}

export interface Advice {
  /** The post as it is on the screen, a moment behind the keys. */
  typed: PostDoc;
  /** Of the open place. */
  here: Problem[];
  /** Of all places, a moment after the typing stops. */
  all: Problem[];
  lengths: ReadonlyMap<string, Length>;
  /** As `typed`, a moment after the typing stops. */
  settled: PostDoc;
  /** How often others had changed the post by then: see `DraftView`. */
  foreign: number;
}

export const lengthAt = ({ state }: PostDoc, channelId: string, room: Room) => {
  const module = room.moduleOf(channelId);
  const settings = room.channel(channelId)?.settings ?? [];
  return (
    module && lengthOf(compose(state, channelId, module), module, settings)
  );
};

const PAUSE = 350;

export function useAdvice(view: DraftView, openId: string | null): Advice {
  const room = useRoom();
  const typed = useMemo(() => asTyped(view, room.me.id), [view, room.me.id]);
  const { foreign } = view;
  const now = useMemo(() => ({ typed, foreign }), [typed, foreign]);
  const then = useSettled(now, PAUSE);
  const later = then.typed;
  const isHere = typed.state.destinations.some(
    ({ channelId }) => channelId === openId,
  );
  // Once it is on its way, nothing of it can be changed here, and "Where it is
  // now" says what can still be done.
  const isOver = /^(?:PUBLISHING|PUBLISHED|ARCHIVED)$/.test(typed.state.status);
  const here = useMemo(
    () =>
      openId && isHere && !isOver ? problemsAt(typed.state, openId, room) : [],
    [typed, openId, isHere, isOver, room],
  );
  const all = useMemo(
    () => (isOver ? [] : allProblems(later.state, room)),
    [later, isOver, room],
  );
  const others = useMemo(() => {
    const ids = later.state.destinations.map(({ channelId }) => channelId);
    return new Map(ids.map((id) => [id, lengthAt(later, id, room)]));
  }, [later, room]);
  const open = useMemo(
    () => (openId && isHere ? lengthAt(typed, openId, room) : undefined),
    [typed, openId, isHere, room],
  );
  const lengths = useMemo(() => {
    const known = [...others, ...(openId ? [[openId, open] as const] : [])];
    return new Map(
      known.flatMap(([id, length]) => (length ? [[id, length]] : [])),
    );
  }, [others, openId, open]);
  const settled = { settled: later, foreign: then.foreign };
  return { typed, here, all, lengths, ...settled };
}

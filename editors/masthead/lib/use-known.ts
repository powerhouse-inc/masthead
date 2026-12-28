/** What only the server knows of a post on its way, for the views. */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { can } from "../../../lib/roles.js";
import { createAsker, type Asker } from "./asker.js";
import { maybeOutKey } from "./may-be-out.js";
import type {
  Actions,
  HeldPost,
  KnownPlace,
  KnownPost,
  PostDoc,
  PublishingState,
} from "./newsroom.js";
import { slotOf } from "./standing.js";
import { useMinute, useReady, useRoom } from "./use-newsroom.js";

interface Askers {
  posts: Asker<KnownPost>;
  publishing: Asker<PublishingState>;
}

/** One set for each newsroom, which has the same actions all the time. */
const all = new WeakMap<Actions, Askers>();
function askersOf(actions: Actions): Askers {
  const found = all.get(actions) ?? {
    posts: createAsker((id) => actions.knownPlaces(id)),
    publishing: createAsker(() => actions.publishing()),
  };
  all.set(actions, found);
  return found;
}

const SOON = 15_000;
const MINUTES = 60_000;

function useAsked<T>(
  asker: Asker<T>,
  id: string,
  of: string | null,
  every: number,
) {
  const { online, asOf } = useReady();
  const isOn = of !== null && online && asOf === undefined;
  const asked = useSyncExternalStore(asker.subscribe, () => asker.get(id));
  useEffect(() => {
    if (!isOn) return;
    asker.want(id, of, every);
    const timer = setInterval(() => asker.want(id, of, every), every);
    return () => clearInterval(timer);
  }, [asker, id, of, every, isOn]);
  return asked;
}

export interface Known {
  /** Null as long as the server hasn't said it of the place as it is now. */
  placeOf: (channelId: string) => KnownPlace | null;
  held: HeldPost | null;
  /** Why the server couldn't say, or null. */
  why: string | null;
}

/** For editors, and about nothing that hasn't begun to go out. */
export function useKnown(post: PostDoc): Known {
  const { actions } = useReady();
  const { me } = useRoom();
  const now = useMinute();
  const { id, revision, state, mayBeOut } = post;
  const at = slotOf(state);
  const isDue = state.status === "APPROVED" && at !== null && at <= now;
  const isOn =
    can(me.role, "handleDelivery", false) &&
    (state.status === "PUBLISHING" || isDue);
  // The end of a send can change what is known without a new revision.
  const of = isOn ? [revision, ...mayBeOut.map(maybeOutKey)].join("\n") : null;
  const { posts } = askersOf(actions);
  const asked = useAsked(posts, id, of, SOON);
  const { value, why } = asked;
  const placeOf = useCallback(
    (channelId: string) => {
      const known = value?.places.find((one) => one.channelId === channelId);
      const place = state.deliveries.find((one) => one.channelId === channelId);
      const isSame =
        known &&
        known.status === place?.status &&
        Date.parse(known.at) === Date.parse(place.at);
      return isSame ? known : null;
    },
    [value, state],
  );
  const held = (isOn && value?.held) || null;
  return useMemo(() => ({ placeOf, held, why }), [placeOf, held, why]);
}

/** What may keep posts from going out, or null as long as nobody knows. */
export function usePublishing(): PublishingState | null {
  const { actions } = useReady();
  const { publishing } = askersOf(actions);
  const { me } = useRoom();
  const asked = useAsked(publishing, me.id, me.role, MINUTES);
  return asked.value;
}

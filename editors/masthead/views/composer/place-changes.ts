/**
 * Adding a place, taking one out, or choosing another main one, and the way back
 * from each. An Undo may be pressed much later. So it goes by what was there
 * when the change was made, with the last words saved, and by what is there by
 * then.
 *
 * It knows no React. `use-places.ts` says what has happened, and asks.
 */
import type {
  Actions,
  Answer,
  Answering,
  Destination,
  PostState,
} from "../../lib/newsroom.js";
import { withPlace } from "../../lib/picking.js";
import type { Room } from "../../lib/room.js";
import type { Field } from "../../lib/words.js";
import type { Draft } from "./draft.js";
import {
  choiceOf,
  choicesOf,
  mainBack,
  wholeChoiceOf,
  withMain,
} from "./placement.js";
import { refusal } from "./saver.js";

/** How to take a change of the places back. */
export interface WayBack {
  /** `approval` is the one that the person agrees to take back, or null. */
  go: (approval: string | null) => Answering<number>;
  /** If nobody goes there, the words that went with the change come beside. */
  leave: () => void;
}

export interface PlacesOf {
  draft: Draft;
  actions: Actions;
  room: Room;
}

/** Null if the post was approved: taking it back would take that along. */
type Changed = Answer<WayBack | null>;

const textField = (channelId: string): Field => `text:${channelId}`;

const wayBack = (
  { draft }: PlacesOf,
  /** The place that is gone since, with its text. */
  gone: Destination | undefined,
  run: (approval: string | null) => Answering<number>,
): WayBack => {
  const leave = () => {
    const text = gone?.text?.trim();
    if (gone && text) draft.putAside(textField(gone.channelId), text);
  };
  return {
    leave,
    async go(approval) {
      const answer = await run(approval);
      if (!answer.ok) leave();
      return answer;
    },
  };
};

/** One more place. The way back is there only until somebody writes for it. */
export async function addPlace(
  places: PlacesOf,
  channelId: string,
): Promise<Changed> {
  const { draft, actions, room } = places;
  const { postId } = draft;
  const answer = await draft.change((on, { state }) =>
    actions.setDestinations(
      postId,
      withPlace(choicesOf(state), channelId, room),
      on,
    ),
  );
  if (!answer.ok) return answer;
  const value = wayBack(places, undefined, (approval) =>
    draft.change((on) => actions.removeDestination(postId, channelId, on), {
      ...{ takesAway: textField(channelId), seen: "" },
      approval,
    }),
  );
  return { ok: true, value };
}

/** Only with the text that is on the screen, never with a newer one. */
export async function takeOut(
  places: PlacesOf,
  channelId: string,
): Promise<Changed> {
  const { draft, actions } = places;
  let before: PostState | undefined;
  const answer = await draft.change(
    (on, { state }) => {
      before = state;
      return actions.removeDestination(draft.postId, channelId, on);
    },
    { takesAway: textField(channelId) },
  );
  if (!answer.ok) return answer;
  const place = before?.destinations.find((one) => one.channelId === channelId);
  const mayGoBack = place && before?.status !== "APPROVED";
  const value = mayGoBack
    ? wayBack(places, place, (approval) => putBack(places, place, approval))
    : null;
  return { ok: true, value };
}

/** Puts a place back, with its text and its image. */
function putBack(
  { draft, actions, room }: PlacesOf,
  place: Destination,
  approval: string | null,
): Answering<number> {
  const { channelId } = place;
  const name = room.channelName(channelId);
  return draft.change(
    (on, { state }) => {
      if (state.destinations.some((one) => one.channelId === channelId)) {
        const message = `Somebody has added ${name} again meanwhile, so it stays as they have it.`;
        return Promise.resolve(refusal(message));
      }
      const all = [...state.destinations.map(choiceOf), wholeChoiceOf(place)];
      return actions.setDestinations(draft.postId, all, on);
    },
    { approval },
  );
}

/** Another main place. Teasers and copies stay, with their texts. */
export async function changeMain(
  places: PlacesOf,
  channelId: string,
): Promise<Changed> {
  const { draft, actions, room } = places;
  const { postId } = draft;
  /** The old one, if it takes no copy, so that its text goes with it. */
  const goneFrom = (state: PostState) => {
    const next = withMain(state, channelId, room);
    return state.destinations.find(
      (one) => next && !next.some((other) => other.channelId === one.channelId),
    );
  };
  const goes = goneFrom(draft.view().post.state);
  let before: PostState | undefined;
  const answer = await draft.change(
    (on, { state }) => {
      before = state;
      const all = withMain(state, channelId, room);
      const same = state.destinations.map(choiceOf);
      return actions.setDestinations(postId, all ?? same, on);
    },
    goes ? { takesAway: textField(goes.channelId) } : {},
  );
  if (!answer.ok) return answer;
  if (!before || before.status === "APPROVED") return { ok: true, value: null };
  const then = before;
  const value = wayBack(places, goneFrom(then), (approval) =>
    draft.change(
      (on, { state }) =>
        actions.setDestinations(
          postId,
          mainBack(then, state.destinations, channelId),
          on,
        ),
      { approval },
    ),
  );
  return { ok: true, value };
}

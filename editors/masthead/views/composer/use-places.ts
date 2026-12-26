/** Adding, changing and taking out places, each with what it says after. */
import type { Answer, DestinationChoice, PostDoc } from "../../lib/newsroom.js";
import { withPlace } from "../../lib/picking.js";
import { delayText } from "../../lib/time.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import { useAskFirst, useIsAskable } from "./AskFirst.js";
import type { Draft } from "./draft.js";
import { changeMain, takeOut, type WayBack } from "./place-changes.js";
import { choiceOf, choicesOf } from "./placement.js";
import { refusal } from "./saver.js";

export function usePlaces(draft: Draft) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const ask = useAskFirst();
  const isAskable = useIsAskable();
  const { postId } = draft;
  const places = { draft, actions, room };

  /** All places anew, made from those that the post has by then. */
  const set = (
    next: (places: PostDoc["state"]["destinations"]) => DestinationChoice[],
  ) =>
    draft.change((revision, { state }) =>
      actions.setDestinations(postId, next(state.destinations), revision),
    );
  /** Only with the text that is on the screen, never with a newer one. */
  const without = (channelId: string, seen: string) =>
    draft.change((on) => actions.removeDestination(postId, channelId, on), {
      takesAway: `text:${channelId}`,
      seen,
    });
  /**
   * An Undo can take back an approval that has come in since. Then it asks, as
   * long as the post is on the screen. Later on, nothing takes that back.
   */
  const back = (way: WayBack | null) => {
    if (way === null) return Promise.resolve(refusal("It stays as it is."));
    if (!isAskable(postId)) return way.go(null);
    return new Promise<Answer<number>>((resolve) =>
      ask(
        () => void way.go(draft.approval()).then(resolve),
        () => {
          way.leave();
          resolve(refusal("It stays as it is."));
        },
      ),
    );
  };

  return {
    isBusy,
    /** As what people mean by it: a teaser, a copy, or a post of its own. */
    add: (channelId: string) =>
      act(
        () =>
          draft.change((on, { state }) =>
            actions.setDestinations(
              postId,
              withPlace(choicesOf(state), channelId, room),
              on,
            ),
          ),
        {
          done: `Added ${room.channelName(channelId)}.`,
          // It has no text yet. One that somebody has written since stays.
          undo: () => without(channelId, ""),
        },
      ),
    remove: (channelId: string) =>
      act(() => takeOut(places, channelId), {
        done: `Took ${room.channelName(channelId)} out.`,
        // Putting it back takes the approval away, so nothing offers it lightly.
        mayUndo: (way) => way !== null,
        undo: back,
      }),
    /** Another main place. Teasers and copies stay, with their texts. */
    setMain: (channelId: string) =>
      act(() => changeMain(places, channelId), {
        done: `${room.channelName(channelId)} is the main place now.`,
        mayUndo: (way) => way !== null,
        undo: back,
      }),
    setRole: (channelId: string, role: DestinationChoice["role"]) =>
      act(() =>
        set((places) =>
          places.map((one) => ({
            ...choiceOf(one),
            ...(one.channelId === channelId
              ? { role, delayMinutes: role === "TEASER" ? one.delayMinutes : 0 }
              : {}),
          })),
        ),
      ),
    setDelay: (channelId: string, delayMinutes: number) =>
      act(
        () =>
          draft.change((revision) =>
            actions.editDestination(
              postId,
              channelId,
              { delayMinutes },
              revision,
            ),
          ),
        {
          done: `${room.channelName(channelId)} follows ${delayMinutes === 0 ? "at once" : `after ${delayText(delayMinutes)}`} now.`,
        },
      ),
  };
}

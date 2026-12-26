/** Adding, changing and taking out places, each with what it says after. */
import type { DestinationChoice, PostDoc } from "../../lib/newsroom.js";
import { delayText } from "../../lib/time.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import type { Draft } from "./draft.js";
import { choiceOf, wholeChoiceOf, withMain } from "./placement.js";

export function usePlaces(draft: Draft) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const { postId } = draft;

  /** All places anew, made from those that the post has by then. */
  const set = (
    next: (places: PostDoc["state"]["destinations"]) => DestinationChoice[],
  ) =>
    draft.change((revision, { state }) =>
      actions.setDestinations(postId, next(state.destinations), revision),
    );
  /** Only with the text that is on the screen, never with a newer one. */
  const without = (channelId: string) =>
    draft.change(
      (revision) => actions.removeDestination(postId, channelId, revision),
      { takesAway: `text:${channelId}` },
    );
  const put = (choice: DestinationChoice) =>
    set((places) => [
      ...places
        .filter((one) => one.channelId !== choice.channelId)
        .map(choiceOf),
      choice,
    ]);

  return {
    isBusy,
    add: (choice: DestinationChoice) =>
      act(() => put(choice), {
        done: `Added ${room.channelName(choice.channelId)}.`,
        undo: () => without(choice.channelId),
      }),
    remove: (channelId: string) => {
      const { state } = draft.view().post;
      const place = state.destinations.find(
        (one) => one.channelId === channelId,
      );
      // Putting it back takes the approval away, so nothing offers it lightly.
      const mayUndo = place && state.status !== "APPROVED";
      return act(() => without(channelId), {
        done: `Took ${room.channelName(channelId)} out.`,
        undo: mayUndo ? () => put(wholeChoiceOf(place)) : undefined,
      });
    },
    /** Another main place. Teasers and copies stay, with their texts. */
    setMain: (channelId: string) => {
      const { state } = draft.view().post;
      const before = state.destinations;
      const name = room.channelName(channelId);
      /** As they were, with whatever has been written since. */
      const back = (places: PostDoc["state"]["destinations"]) =>
        before.map((one) =>
          places.some((place) => place.channelId === one.channelId)
            ? choiceOf(one)
            : wholeChoiceOf(one),
        );
      return act(
        () =>
          draft.change((revision, { state: now }) =>
            actions.setDestinations(
              postId,
              withMain(now, channelId, room) ?? now.destinations.map(choiceOf),
              revision,
            ),
          ),
        {
          done: `${name} is the main place now.`,
          undo: state.status === "APPROVED" ? undefined : () => set(back),
        },
      );
    },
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

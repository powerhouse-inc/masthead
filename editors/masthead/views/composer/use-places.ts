/** Adding, changing and taking out places, each with what it says after. */
import type {
  Answer,
  Destination,
  DestinationChoice,
  PostDoc,
} from "../../lib/newsroom.js";
import { withPlace } from "../../lib/picking.js";
import { quoted } from "../../lib/standing.js";
import { delayText } from "../../lib/time.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import { useMounted } from "../../lib/use-mounted.js";
import { useAskFirst } from "./AskFirst.js";
import type { Draft } from "./draft.js";
import {
  choiceOf,
  choicesOf,
  mainBack,
  wholeChoiceOf,
  withMain,
} from "./placement.js";
import { refusal } from "./saver.js";

export function usePlaces(draft: Draft) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct(draft.view().post);
  const title = quoted(draft.view().post);
  const ask = useAskFirst();
  const isMounted = useMounted();
  const { postId } = draft;

  /** All places anew, made from those that the post has by then. */
  const set = (
    next: (places: PostDoc["state"]["destinations"]) => DestinationChoice[],
  ) =>
    draft.change((revision, { state }) =>
      actions.setDestinations(postId, next(state.destinations), revision),
    );
  /** Only with the text that is on the screen, never with a newer one. */
  const without = (channelId: string, seen?: string) =>
    draft.change((on) => actions.removeDestination(postId, channelId, on), {
      takesAway: `text:${channelId}`,
      ...(seen === undefined ? {} : { seen }),
    });
  /**
   * Puts a place back, with its text. `approval` is the one that the person
   * knew of when it went: if there is another by now, they are asked, as long
   * as the post is on their screen. Whatever stops it, the text stays in sight.
   */
  async function putBack(place: Destination, approval: string | null) {
    const { channelId } = place;
    const name = room.channelName(channelId);
    const answer = await draft.change(
      (on, { state }) => {
        if (state.destinations.some((one) => one.channelId === channelId)) {
          const message = `Somebody has added ${name} again meanwhile, so it stays as they have it.`;
          return Promise.resolve(refusal(message));
        }
        const back = wholeChoiceOf(place);
        const all = [...state.destinations.map(choiceOf), back];
        return actions.setDestinations(postId, all, on);
      },
      { approval },
    );
    const text = place.text?.trim();
    if (!answer.ok && text) draft.putAside(`text:${channelId}`, text);
    return answer;
  }
  const askedBack = (place: Destination, approval: string | null) => () =>
    !isMounted() || draft.approval() === approval
      ? putBack(place, approval)
      : new Promise<Answer<number>>((resolve) =>
          ask(
            () => void putBack(place, draft.approval()).then(resolve),
            () => resolve(refusal("It stays as it is.")),
          ),
        );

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
          done: `Added ${room.channelName(channelId)} to ${title}.`,
          // It has no text yet. One that somebody has written since stays.
          undo: () => without(channelId, ""),
        },
      ),
    remove: (channelId: string) => {
      const { state } = draft.view().post;
      const place = state.destinations.find(
        (one) => one.channelId === channelId,
      );
      // Putting it back takes the approval away, so nothing offers it lightly.
      const mayUndo = place && state.status !== "APPROVED";
      const approval = draft.approval();
      return act(() => without(channelId), {
        done: `Took ${room.channelName(channelId)} out of ${title}.`,
        undo: mayUndo ? askedBack(place, approval) : undefined,
      });
    },
    /** Another main place. Teasers and copies stay, with their texts. */
    setMain: (channelId: string) => {
      const { state: before } = draft.view().post;
      const name = room.channelName(channelId);
      return act(
        () =>
          draft.change((on, { state: now }) =>
            actions.setDestinations(
              postId,
              withMain(now, channelId, room) ?? now.destinations.map(choiceOf),
              on,
            ),
          ),
        {
          done: `${name} is the main place of ${title} now.`,
          undo:
            before.status === "APPROVED"
              ? undefined
              : () => set((now) => mainBack(before, now, channelId)),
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
          done: `${room.channelName(channelId)} follows ${title} ${delayMinutes === 0 ? "at once" : `after ${delayText(delayMinutes)}`} now.`,
        },
      ),
  };
}

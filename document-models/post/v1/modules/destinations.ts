/** Where the post goes, and what each place gets. */
import { ph } from "document-model";
import { currentReviews, openRequests } from "../../approval.js";
import { assertDelay, assertDestinations } from "../../../shared/checks.js";
import { DestinationRole, postModel } from "../definition.js";
import {
  DestinationNotFound,
  DuplicateDestination,
  Frozen,
  InvalidDelay,
  MainPlaceNeeded,
  MediaNotFound,
  NotSetUp,
  TwoMainPlaces,
} from "../errors.js";
import { assertNotFrozen, isBlank, type State } from "./checks.js";
import { findMedia } from "./content.js";
import { recordChange } from "./contributors.js";
import { byAndAt } from "./inputs.js";

export const DestinationInput = ph.input("DestinationInput", {
  description:
    "Left out, the text and media of a channel stay as they are. Null means the post's own body and cover.",
  fields: {
    channelId: ph.OID({ required: true }),
    role: ph.ref(DestinationRole, { required: true }),
    text: ph.String(),
    mediaId: ph.OID(),
    delayMinutes: ph.Int({ required: true }),
  },
});

export function findDestination(
  state: State,
  channelId: string,
): State["destinations"][number] {
  const destination = state.destinations.find(
    (candidate) => candidate.channelId === channelId,
  );
  if (destination === undefined) {
    throw new DestinationNotFound(`The post doesn't go to ${channelId}.`);
  }
  return destination;
}

interface Choice {
  text?: string | null;
  mediaId?: string | null;
}

/** The text and media after a change that may leave either of them out. */
export function chosen(
  state: State,
  { text, mediaId }: Choice,
  current?: Choice,
) {
  if (mediaId != null) findMedia(state, mediaId);
  return {
    text: text === undefined ? (current?.text ?? null) : filled(text),
    mediaId: (mediaId === undefined ? current?.mediaId : mediaId) ?? null,
  };
}

/** The destination's own text and media, or the post's where it has none. */
export const textAndMedia = (state: State, { text, mediaId }: Choice) => ({
  text: text ?? state.body,
  mediaId: mediaId ?? state.coverId,
});

/** Whether two choices of text and media publish the same. */
export function publishesSame(state: State, one: Choice, other: Choice) {
  const before = textAndMedia(state, one);
  const after = textAndMedia(state, other);
  return before.text === after.text && before.mediaId === after.mediaId;
}

/**
 * Like `recordChange`. If every destination publishes what it did before, those
 * who asked for changes still do.
 */
function recordDestinationChange(
  state: State,
  same: boolean,
  by: { id: string },
  at: string,
) {
  const kept = same ? openRequests(currentReviews(state)) : [];
  recordChange(state, by, at);
  for (const request of kept) request.contentRevision = state.contentRevision;
}

/** A blank text is stored as null, so there is one way to have none. */
const filled = (text: string | null) => (isBlank(text) ? null : text);

export const postDestinations = postModel.module("destinations", {
  operations: ({ global }) => ({
    setDestinations: global({
      input: ph.input({
        fields: {
          destinations: ph.list(ph.ref(DestinationInput, { required: true }), {
            required: true,
          }),
          ...byAndAt,
        },
      }),
      errors: [
        NotSetUp,
        Frozen,
        InvalidDelay,
        DuplicateDestination,
        TwoMainPlaces,
        MainPlaceNeeded,
        MediaNotFound,
      ],
      reduce(state, input) {
        assertNotFrozen(state);
        assertDestinations(input.destinations);
        const destinations = input.destinations.map((next) => {
          const { channelId, role, delayMinutes } = next;
          const current = state.destinations.find(
            (candidate) => candidate.channelId === channelId,
          );
          const choice = chosen(state, next, current);
          return { channelId, role, ...choice, delayMinutes };
        });
        const changed = destinations.some(
          (next) =>
            !state.destinations.some(
              (current) =>
                current.channelId === next.channelId &&
                current.role === next.role &&
                current.text === next.text &&
                current.mediaId === next.mediaId,
            ),
        );
        const same = destinations.every((next) =>
          state.destinations.some(
            (current) =>
              current.channelId === next.channelId &&
              publishesSame(state, current, next),
          ),
        );
        state.destinations = destinations;
        // A place less, or another delay, changes no approved words.
        if (changed) recordDestinationChange(state, same, input.by, input.at);
      },
    }),

    editDestination: global({
      input: ph.input({
        description:
          "Fields left out stay as they are. Null for text or media means the post's own body or cover.",
        fields: {
          channelId: ph.OID({ required: true }),
          text: ph.String(),
          mediaId: ph.OID(),
          delayMinutes: ph.Int(),
          ...byAndAt,
        },
      }),
      errors: [
        NotSetUp,
        Frozen,
        DestinationNotFound,
        InvalidDelay,
        MediaNotFound,
      ],
      reduce(state, input) {
        assertNotFrozen(state);
        const destination = findDestination(state, input.channelId);
        const delayMinutes = input.delayMinutes ?? destination.delayMinutes;
        assertDelay(delayMinutes);
        const choice = chosen(state, input, destination);
        const changed =
          choice.text !== destination.text ||
          choice.mediaId !== destination.mediaId;
        const same = publishesSame(state, destination, choice);
        Object.assign(destination, choice, { delayMinutes });
        if (changed) recordDestinationChange(state, same, input.by, input.at);
      },
    }),

    removeDestination: global({
      input: ph.input({
        fields: { channelId: ph.OID({ required: true }), ...byAndAt },
      }),
      errors: [NotSetUp, Frozen, DestinationNotFound, MainPlaceNeeded],
      reduce(state, input) {
        assertNotFrozen(state);
        findDestination(state, input.channelId);
        const kept = state.destinations.filter(
          ({ channelId }) => channelId !== input.channelId,
        );
        assertDestinations(kept);
        state.destinations = kept;
      },
    }),
  }),
});

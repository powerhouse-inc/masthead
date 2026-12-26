/** Where the post goes, and what each place gets. */
import { ph } from "document-model";
import { openRequests, reviewsOfText } from "../../approval.js";
import { fingerprint, textAndMedia } from "../../fingerprint.js";
import { assertDelay, assertDestinations } from "../../../shared/checks.js";
import { DestinationRole, postModel } from "../definition.js";
import {
  DestinationNotFound,
  DuplicateDestination,
  Frozen,
  InvalidDelay,
  InvalidId,
  MainPlaceNeeded,
  MediaNotFound,
  MediaNotWanted,
  NotSetUp,
  TwoMainPlaces,
} from "../errors.js";
import { isBlank } from "../../complete.js";
import { assertNotFrozen, type State } from "./checks.js";
import { findMedia } from "./content.js";
import { recordChange } from "./contributors.js";
import { assertIds, byAndAt } from "./inputs.js";

export const DestinationInput = ph.input("DestinationInput", {
  description:
    "Left out, the text and media of a channel stay as they are. Null means the post's own body and cover. withoutMedia leaves the cover out too; a mediaId clears it.",
  fields: {
    channelId: ph.OID({ required: true }),
    role: ph.ref(DestinationRole, { required: true }),
    text: ph.String(),
    mediaId: ph.OID(),
    withoutMedia: ph.Boolean(),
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
  withoutMedia?: boolean | null;
}

/** The text and media after a change that may leave any of them out. */
export function chosen(
  state: State,
  { text, mediaId, withoutMedia }: Choice,
  current?: Choice,
) {
  if (mediaId != null) findMedia(state, mediaId);
  const choice = {
    text: text === undefined ? (current?.text ?? null) : filled(text),
    mediaId: (mediaId === undefined ? current?.mediaId : mediaId) ?? null,
    // Choosing an image or video clears it.
    withoutMedia:
      withoutMedia ?? (mediaId == null && (current?.withoutMedia ?? false)),
  };
  if (choice.withoutMedia && choice.mediaId !== null) {
    throw new MediaNotWanted(
      "A place without media can't have media of its own. To leave it out, set mediaId to null; to send it, set withoutMedia to false.",
    );
  }
  return choice;
}

/** Whether two choices of text and media publish the same. */
export function publishesSame(state: State, one: Choice, other: Choice) {
  const before = textAndMedia(state, one);
  const after = textAndMedia(state, other);
  return before.text === after.text && before.mediaId === after.mediaId;
}

/** Lets verdicts on the post before a change hold for the post after it. */
function carryOver(state: State, reviews: State["reviews"]) {
  const contentHash = fingerprint(state);
  for (const review of reviews) {
    review.contentHash = contentHash;
    review.contentRevision = state.contentRevision;
  }
}

/**
 * Like `recordChange`, with the reviews of the post before the change. If every
 * destination publishes what it did then, those who asked for changes still do.
 */
function recordDestinationChange(
  state: State,
  reviews: State["reviews"],
  same: boolean,
  by: { id: string },
  at: string,
) {
  recordChange(state, by, at);
  if (same) carryOver(state, openRequests(reviews));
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
        InvalidId,
        NotSetUp,
        Frozen,
        InvalidDelay,
        DuplicateDestination,
        TwoMainPlaces,
        MainPlaceNeeded,
        MediaNotFound,
        MediaNotWanted,
      ],
      reduce(state, input) {
        assertIds(input);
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
                current.mediaId === next.mediaId &&
                current.withoutMedia === next.withoutMedia,
            ),
        );
        const same = destinations.every((next) =>
          state.destinations.some(
            (current) =>
              current.channelId === next.channelId &&
              publishesSame(state, current, next),
          ),
        );
        const reviews = reviewsOfText(state);
        state.destinations = destinations;
        if (changed) {
          recordDestinationChange(state, reviews, same, input.by, input.at);
        } else {
          // A place less, or another delay, changes no approved words.
          carryOver(state, reviews);
        }
      },
    }),

    editDestination: global({
      input: ph.input({
        description:
          "Fields left out stay as they are. Null for text or media means the post's own body or cover. withoutMedia leaves the cover out too; a mediaId clears it.",
        fields: {
          channelId: ph.OID({ required: true }),
          text: ph.String(),
          mediaId: ph.OID(),
          withoutMedia: ph.Boolean(),
          delayMinutes: ph.Int(),
          ...byAndAt,
        },
      }),
      errors: [
        InvalidId,
        NotSetUp,
        Frozen,
        DestinationNotFound,
        InvalidDelay,
        MediaNotFound,
        MediaNotWanted,
      ],
      reduce(state, input) {
        assertIds(input);
        assertNotFrozen(state);
        const destination = findDestination(state, input.channelId);
        const delayMinutes = input.delayMinutes ?? destination.delayMinutes;
        assertDelay(delayMinutes);
        const choice = chosen(state, input, destination);
        const changed =
          choice.text !== destination.text ||
          choice.mediaId !== destination.mediaId ||
          choice.withoutMedia !== destination.withoutMedia;
        const same = publishesSame(state, destination, choice);
        const reviews = reviewsOfText(state);
        Object.assign(destination, choice, { delayMinutes });
        if (changed) {
          recordDestinationChange(state, reviews, same, input.by, input.at);
        }
      },
    }),

    removeDestination: global({
      input: ph.input({
        fields: { channelId: ph.OID({ required: true }), ...byAndAt },
      }),
      errors: [
        InvalidId,
        NotSetUp,
        Frozen,
        DestinationNotFound,
        MainPlaceNeeded,
      ],
      reduce(state, input) {
        assertIds(input);
        assertNotFrozen(state);
        findDestination(state, input.channelId);
        const kept = state.destinations.filter(
          ({ channelId }) => channelId !== input.channelId,
        );
        assertDestinations(kept);
        const reviews = reviewsOfText(state);
        state.destinations = kept;
        // A place less changes no approved words.
        carryOver(state, reviews);
      },
    }),
  }),
});

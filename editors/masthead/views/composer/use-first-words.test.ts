import { describe, expect, it } from "vitest";
import { roomFor } from "../../dev/testing.js";
import {
  mainOffers,
  offers,
  withMain,
  withoutPlace,
  withPlace,
  withRole,
  type PlaceChoice,
} from "../../lib/picking.js";
import type { Destination } from "../../lib/newsroom.js";
import { placesOf } from "../../lib/places.js";
import { fieldOf } from "./typed.js";

const { room, post } = roomFor("noor");
const { state } = post("kettle");

/** Every choice of places that New post can end in, whatever one presses. */
function allChoices(): PlaceChoice[][] {
  const nameOf = (places: readonly PlaceChoice[]) =>
    places
      .map(({ channelId, role }) => `${channelId}:${role}`)
      .toSorted()
      .join();
  const all = new Map<string, PlaceChoice[]>([["", []]]);
  for (const places of all.values()) {
    const ids = room.publication.channels.map(({ id }) => id);
    const next = [
      ...offers(places, room).map((o) => withPlace(places, o.channelId, room)),
      ...mainOffers(places, room).map(
        (o) => withMain(places, o.channelId, room).places,
      ),
      withMain(places, null, room).places,
      ...ids.map((id) => withoutPlace(places, id, room).places),
      ...ids.flatMap((id) =>
        (["MAIN", "TEASER", "COPY", "POST"] as const).map(
          (role) => withRole(places, id, role, room).places,
        ),
      ),
    ];
    for (const one of next) {
      if (!all.has(nameOf(one))) all.set(nameOf(one), one);
    }
  }
  return [...all.values()];
}

describe("after “Start writing”", () => {
  it("the open tab has a field for the text, for every choice of places", () => {
    const choices = allChoices();
    expect(choices.length).toBeGreaterThan(200);
    const without = choices.filter((places) => {
      const destinations = places.map((place) => ({
        ...{ mediaId: null, text: null, withoutMedia: false },
        ...place,
      })) as unknown as Destination[];
      const first = placesOf({ ...state, destinations }).at(0);
      return first !== undefined && fieldOf(first, {}) !== "body";
    });
    expect(without).toEqual([]);
  });
});

/** Combinations to begin with. Choosing one is one key, and starting the next. */
import { memo, useMemo } from "react";
import type { PlaceChoice } from "../../lib/picking.js";
import {
  nameFor,
  presetIn,
  samePlaces,
  whyUnusable,
  type Preset,
} from "../../lib/presets.js";
import type { Room } from "../../lib/room.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { MiniLine } from "./MiniLine.js";

export interface PresetCard {
  key: string;
  name: string;
  places: readonly PlaceChoice[];
  /** Null for what this person has put together. */
  preset: Preset | null;
  /** Why it can't be chosen. */
  why: string | null;
}

/** What there is to choose from, in the order of the keys. */
export function useCards(own: readonly PlaceChoice[] | null): PresetCard[] {
  const room = useRoom();
  return useMemo(() => cardsIn(room, own), [room, own]);
}

function cardsIn(room: Room, own: readonly PlaceChoice[] | null) {
  const cards = room.publication.presets.map((preset): PresetCard => ({
    key: preset.id,
    name: preset.name,
    places: preset.destinations,
    preset,
    why: whyUnusable(preset.destinations, room),
  }));
  if (own && own.length > 0 && !presetIn(own, room)) {
    const name = `Your own: ${nameFor(own, room)}`;
    cards.push({ key: "own", name, places: own, preset: null, why: null });
  }
  return cards;
}

export const Presets = memo(function Presets({
  cards,
  places,
  form,
  hasKeys,
  onChoose,
}: {
  cards: readonly PresetCard[];
  places: readonly PlaceChoice[];
  form: string;
  /** Whether the numbers do something, so that they are shown. */
  hasKeys: boolean;
  onChoose: (card: PresetCard) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mh-label">Start from a preset</legend>
      <div className="mh-presets">
        {cards.map((card, index) => (
          <label key={card.key} className="mh-choice">
            <input
              type="radio"
              className="sr-only"
              name="preset"
              form={form}
              data-card={card.key}
              checked={samePlaces(card.places, places)}
              disabled={card.why !== null && !samePlaces(card.places, places)}
              onChange={() => onChoose(card)}
            />
            <MiniLine places={card.places} />
            <span className="flex min-w-0 items-start justify-between gap-2">
              <span className="min-w-0">
                <b className="font-semibold wrap-anywhere">{card.name}</b>
                {card.why !== null && (
                  <span className="block text-mh-sm font-semibold text-mh-red">
                    {card.why}
                  </span>
                )}
              </span>
              {hasKeys && index < 9 && card.why === null && (
                <kbd
                  className="mh-kbd mt-0.5 text-mh-ink-soft mh-phone:hidden!"
                  aria-hidden="true"
                >
                  {index + 1}
                </kbd>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
});

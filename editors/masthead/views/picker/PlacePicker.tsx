/**
 * Where a post goes: the main place on top, what follows it on a line below, and
 * what stands on its own beside. It only ever hands out a combination that
 * works, and never keeps one to itself.
 */
import { memo, useLayoutEffect, useRef, useState } from "react";
import {
  mainIn,
  offers,
  withDelay,
  withMain,
  withPlace,
  withRole,
  withoutPlace,
  type PlaceChoice,
} from "../../lib/picking.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { Chip } from "../../ui/index.js";
import { MainPlace } from "./MainPlace.js";
import { PlaceRow } from "./PlaceRow.js";

export interface PlacePickerProps {
  places: readonly PlaceChoice[];
  /** `isUndo`: these are the places from before the last change. */
  onChange: (places: PlaceChoice[], isUndo?: boolean) => void;
}

interface Changed {
  /** What it did to other places. */
  notes: string[];
  before: readonly PlaceChoice[];
  after: readonly PlaceChoice[];
}

export const PlacePicker = memo(function PlacePicker({
  places,
  onChange,
}: PlacePickerProps) {
  const room = useRoom();
  const part = useRef<HTMLDivElement>(null);
  const [changed, setChanged] = useState<Changed | null>(null);
  const [said, setSaid] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  /** Where the focus goes once the thing it was on is gone. */
  const nextFocus = useRef<string[]>([]);
  useLayoutEffect(() => {
    const wanted = nextFocus.current;
    nextFocus.current = [];
    for (const key of wanted) {
      const found = part.current?.querySelector<HTMLElement>(
        `[data-focus="${CSS.escape(key)}"]`,
      );
      if (!found) continue;
      // A chip is in a frame of its own.
      const target = found.querySelector<HTMLElement>("button") ?? found;
      return target.focus({ preventScroll: true });
    }
  }, [places]);

  const main = mainIn(places);
  const linked = places.filter(
    ({ role }) => role === "TEASER" || role === "COPY",
  );
  const alone = places.filter(({ role }) => role === "POST");
  const offered = offers(places, room);
  const name = (channelId: string) => room.channelName(channelId);

  function change(after: PlaceChoice[], notes: string[] = [], what = "") {
    setChanged(notes.length > 0 ? { notes, before: places, after } : null);
    setSaid(what);
    setFresh(null);
    onChange(after);
  }
  function add(channelId: string) {
    const index = offered.findIndex((one) => one.channelId === channelId);
    const others = [...offered.slice(index + 1), ...offered.slice(0, index)];
    nextFocus.current = [
      ...others.map((one) => `add ${one.channelId}`),
      `delay ${channelId}`,
    ];
    change(withPlace(places, channelId, room), [], `${name(channelId)} added.`);
    setFresh(channelId);
  }
  function remove(channelId: string) {
    nextFocus.current = [`add ${channelId}`];
    const next = withoutPlace(places, channelId, room);
    change(next.places, next.notes, `${name(channelId)} removed.`);
  }

  const row = (place: PlaceChoice) => (
    <PlaceRow
      key={place.channelId}
      place={place}
      places={places}
      isFresh={fresh === place.channelId}
      onRole={(role) => {
        const next = withRole(places, place.channelId, role, room);
        change(next.places, next.notes);
      }}
      onDelay={(minutes) => change(withDelay(places, place.channelId, minutes))}
      onRemove={() => remove(place.channelId)}
    />
  );
  const chips = (some: typeof offered) =>
    some.map(({ channelId, role }) => (
      <span key={channelId} data-focus={`add ${channelId}`}>
        <Chip
          moduleId={room.channel(channelId)?.moduleId}
          onClick={() => add(channelId)}
        >
          <span className="sr-only">Add </span>
          {role === "COPY" && "Copy on "}
          {name(channelId)}
        </Chip>
      </span>
    ));
  const toLink = offered.filter(({ role }) => role !== "POST");
  const toStand = offered.filter(({ role }) => role === "POST");
  // Only what came out of the last change here, and not of a preset.
  const news = changed?.after === places ? changed : null;

  return (
    <div ref={part} className="mh-picker">
      <MainPlace
        places={places}
        main={main}
        onChoose={(channelId) => {
          const next = withMain(places, channelId, room);
          change(next.places, next.notes);
        }}
      />
      {main && (linked.length > 0 || toLink.length > 0) && (
        <div className="mh-wire" data-ends={toLink.length === 0 || undefined}>
          <ul aria-label={`What follows ${name(main.channelId)}`}>
            {linked.map(row)}
          </ul>
          {toLink.length > 0 && (
            <div
              className="mh-add"
              role="group"
              aria-label="Add a place that follows"
            >
              {chips(toLink)}
            </div>
          )}
        </div>
      )}
      {(alone.length > 0 || toStand.length > 0) && (
        <div className={main ? "mt-5" : "mt-2"}>
          {main && alone.length > 0 && (
            <h3 className="mh-label">Beside it, on their own</h3>
          )}
          <ul className="mh-loose" aria-label="Posts on their own">
            {alone.map(row)}
          </ul>
          {toStand.length > 0 && (
            <div
              className="mh-add"
              role="group"
              aria-label="Add a post of its own"
            >
              {chips(toStand)}
            </div>
          )}
        </div>
      )}
      <div role="status">
        <span className="sr-only">{said}</span>
        {news && (
          <p className="mt-3 text-mh-sm">
            {news.notes.join(" ")}{" "}
            <button
              type="button"
              className="mh-link"
              onClick={() => {
                nextFocus.current = ["main"];
                setChanged(null);
                setSaid("");
                onChange([...news.before], true);
              }}
            >
              Undo
            </button>
          </p>
        )}
      </div>
    </div>
  );
});

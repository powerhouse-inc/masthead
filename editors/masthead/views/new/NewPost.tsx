/** New post: where it goes, how it starts, when it goes out. */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { withPlaces, withPreset } from "../../lib/new-draft.js";
import { slotTrouble, type When } from "../../lib/new-slot.js";
import { hrefOf, type Place } from "../../lib/place.js";
import { mainIn, type PlaceChoice } from "../../lib/picking.js";
import { whyNoStart } from "../../lib/presets.js";
import { useLetters } from "../../lib/use-letters.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { useKeys } from "../../lib/use-shortcuts.js";
import { Button, EmptyState, LinkButton } from "../../ui/index.js";
import { useIsPhone } from "../../lib/use-width.js";
import { NotReady } from "../picker/NotReady.js";
import { PlacePicker } from "../picker/PlacePicker.js";
import { DraftRows } from "./DraftRows.js";
import { IdeaLine } from "./IdeaLine.js";
import { Presets, useCards, type PresetCard } from "./Presets.js";
import { SavePreset } from "./SavePreset.js";
import { Starts } from "./Starts.js";
import { useDraft } from "./use-draft.js";
import { useKeepClear } from "./use-keep-clear.js";
import { WhenField } from "./WhenField.js";

/** Another slot or another person starts anew. */
export function NewPost({ place }: { place: Place }) {
  const { me } = useReady();
  return <Sheet key={`${me.id} ${place.id} ${place.detail}`} place={place} />;
}

function Sheet({ place }: { place: Place }) {
  const room = useRoom();
  const now = useMinute();
  const hasKeys = useLetters();
  const isPhone = useIsPhone();
  const form = useId();
  const part = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const idea = useRef<HTMLFormElement>(null);
  const [isIdeaOpen, setIdeaOpen] = useState(false);
  // Enter starts at once, so the focus begins on what is chosen, and comes back
  // to it when the thing it was on is gone.
  const focusChosen = useCallback(() => {
    const chosen =
      part.current?.querySelector<HTMLElement>("input[data-card]:checked") ??
      part.current?.querySelector<HTMLElement>(".mh-go button");
    chosen?.focus({ preventScroll: true });
  }, []);
  const refocus = () => requestAnimationFrame(focusChosen);
  const desk = useDraft(place, refocus);
  const { draft, notes, change, isBusy, refused, others, free } = desk;
  const cards = useCards(draft.own);
  const { places } = draft;

  useEffect(focusChosen, [focusChosen]);

  useEffect(() => {
    if (refused !== null) end.current?.scrollIntoView({ block: "nearest" });
  }, [refused]);
  useKeepClear(part, end, isPhone);

  // The rest of the page stays as it is while somebody types.
  const choose = useCallback(
    ({ preset, places: own }: PresetCard) =>
      change((before) =>
        preset
          ? withPreset(before, preset, room)
          : withPlaces(before, [...own], room),
      ),
    [change, room],
  );
  const ownBefore = useRef(draft.own);
  const setPlaces = useCallback(
    (next: PlaceChoice[], isUndo = false) =>
      change((before) => {
        if (isUndo) return { ...before, places: next, own: ownBefore.current };
        ownBefore.current = before.own;
        return withPlaces(before, next, room);
      }),
    [change, room],
  );
  const setWhen = useCallback((when: When) => change({ when }), [change]);
  const trouble = slotTrouble(draft.when, others, room, now);
  const why =
    whyNoStart(places, room) ??
    (trouble?.stops ? "Choose another time first." : null);

  function openIdea() {
    flushSync(() => setIdeaOpen(true));
    idea.current?.querySelector("input")?.focus();
  }
  useKeys(part, ({ letter, digit }) => {
    if (letter === "n") {
      openIdea();
      return true;
    }
    const card = digit === null ? undefined : cards.at(digit - 1);
    if (!card || card.why !== null) return false;
    choose(card);
    if (!trouble?.stops) void desk.make();
    return true;
  });

  const start = (
    <div ref={end} className="mh-go">
      <div role="alert" className="text-mh-red not-empty:mb-2.5">
        {refused !== null && <p className="font-semibold">{refused}</p>}
      </div>
      {refused !== null && desk.isUnheard && (
        <p className="mb-2.5">
          <button
            type="button"
            className="mh-link"
            onClick={() => {
              desk.startAnother();
              refocus();
            }}
          >
            Start another post instead
          </button>
        </p>
      )}
      <span className="mh-start">
        <Button
          look="solid"
          type="submit"
          form={form}
          busy={isBusy}
          busyLabel="Starting"
          why={why}
        >
          Start writing
        </Button>
      </span>
    </div>
  );
  return (
    <div ref={part} className="px-(--mh-gutter) pt-6 pb-10 mh-phone:pb-0!">
      <header className="mb-7 flex flex-wrap items-start justify-between gap-x-8 gap-y-4 mh-phone:mb-6!">
        <h1 className="font-mh-head text-mh-h-xl leading-none">
          Where does it go?
        </h1>
        <IdeaLine
          input={idea}
          hasKeys={hasKeys}
          isOpen={isIdeaOpen}
          onOpen={openIdea}
        />
      </header>
      <DraftRows desk={desk} onDone={refocus} />
      {desk.isLoose && (
        <p role="alert" className="mb-6 font-semibold text-mh-red">
          This device can’t keep what you type here. Start writing or save the
          idea before you close this tab, or it is gone.
        </p>
      )}
      {(desk.mayStartOver || notes.length > 0) && (
        <div className="mb-6 grid justify-items-start gap-1" role="status">
          {notes.map((note) => (
            <p key={note} className="font-semibold">
              {note}
            </p>
          ))}
          {desk.mayStartOver && (
            <p>
              This is where you left off.{" "}
              <button
                type="button"
                className="mh-link"
                disabled={isBusy}
                onClick={() => {
                  desk.startOver();
                  refocus();
                }}
              >
                Start over
              </button>
            </p>
          )}
        </div>
      )}
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault();
          if (why === null) void desk.make();
        }}
      />
      <div className="mh-newpost">
        <div className="min-w-0">
          {cards.length > 0 ? (
            <Presets
              cards={cards}
              places={places}
              form={form}
              hasKeys={hasKeys}
              onChoose={choose}
            />
          ) : (
            <>
              <h2 className="mh-label">No presets yet</h2>
              <p className="text-mh-ink-soft">
                A preset keeps places that you often use together. With one, a
                new post takes two keys.
              </p>
            </>
          )}
          {hasKeys && cards.length > 0 && (
            <p className="mt-2.5 text-mh-sm text-mh-ink-soft mh-phone:hidden!">
              Enter starts writing. A number starts with that preset.
            </p>
          )}
          <SavePreset places={places} onSaved={refocus} />
        </div>
        <section className="min-w-0" aria-labelledby={`${form}places`}>
          <h2 id={`${form}places`} className="mh-label">
            {mainIn(places)
              ? `The full post goes here${places.some(({ role }) => role === "TEASER") ? ", the teasers link to it" : ""}`
              : places.length > 0
                ? "Each post stands on its own"
                : "Choose where it goes"}
          </h2>
          {room.publication.channels.length > 0 ? (
            <PlacePicker places={places} onChange={setPlaces} />
          ) : (
            <EmptyState
              action={
                <LinkButton look="solid" href={hrefOf("integrations")}>
                  Open integrations
                </LinkButton>
              }
            >
              There is no place to publish to yet. Connect one first.
            </EmptyState>
          )}
          <NotReady places={places} />
        </section>
        <div className="grid min-w-0 gap-6">
          <Starts draft={draft} form={form} onChange={change} />
          <WhenField
            when={draft.when}
            places={places}
            posts={others}
            free={free}
            onChange={setWhen}
          />
          {!isPhone && start}
        </div>
      </div>
      {isPhone && start}
    </div>
  );
}

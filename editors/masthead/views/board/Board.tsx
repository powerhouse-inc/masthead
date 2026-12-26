/** All posts by how far they are. Moving one does the step that it means. */
import {
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  boardOf,
  isFiltering,
  neededBy,
  needsOlder,
  recentFrom,
  STEPS,
  type Column,
  type Step,
} from "../../lib/board.js";
import { hrefOfBoard, type BoardView } from "../../lib/board-view.js";
import { hrefOf, type Place } from "../../lib/place.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { useOlder, type Older } from "../../lib/use-older.js";
import { useIsPhone, useWidth } from "../../lib/use-width.js";
import { startOf } from "../../lib/weeks.js";
import {
  EmptyState,
  LinkButton,
  Moving,
  StatusMark,
  type MoveChoice,
} from "../../ui/index.js";
import { Example } from "../Example.js";
import { OlderNote } from "../calendar/OlderNote.js";
import { Archive } from "./Archive.js";
import { BoardColumn, statusOf, type Extra } from "./BoardColumn.js";
import { BoardHead } from "./BoardHead.js";
import { BoardJump } from "./BoardJump.js";
import { focusCard, onCardKey } from "./card-keys.js";
import { Glide } from "./Glide.js";
import { ReadPanel } from "../ReadPanel.js";
import { SureDialog } from "./SureDialog.js";
import { useBoardFocus } from "./use-board-focus.js";
import { useBoardMoves } from "./use-board-moves.js";
import { useBoardView } from "./use-board-view.js";
import { spotFor, useComeBack, useStart } from "./use-come-back.js";

/** Narrower than this, six columns side by side have no room for a title. */
const SIX = 1020;

/**
 * So many cards are shown at first, by how many columns stand side by side. Of
 * two rows, the second one is in sight as well.
 */
const LIMIT = { 1: 8, 3: 4, 6: 25 } as const;

const EMPTY: Record<Step, string> = {
  IDEA: "No ideas. Write one down with New post.",
  DRAFT: "Nobody is writing. An idea becomes a draft once it has a text.",
  IN_REVIEW: "Nothing to review.",
  CHANGES_REQUESTED: "Nothing was sent back.",
  APPROVED: "Nothing is ready to go out.",
  OUT: "Nothing went out in the last two weeks.",
};
/** What a first week could bring. Nobody has to ask for changes at once. */
const EXAMPLES: Partial<Record<(typeof STEPS)[number], ReactNode>> = {
  IDEA: <Example>Why do bikes squeak?</Example>,
  DRAFT: <Example note="Mon, 10:00">Five knots that hold</Example>,
  IN_REVIEW: <Example note="Waits for you">The glue that let go</Example>,
  APPROVED: (
    <Example kind="ink" note="Goes out by itself">
      A kettle, taken apart
    </Example>
  ),
  OUT: <Example>Hello, readers</Example>,
};
/** For a phone, where the columns are too far apart to tap them. */
const PLACES: readonly MoveChoice[] = [...STEPS, "ARCHIVED" as const].map(
  (key) => ({ key, mark: <StatusMark status={statusOf(key)} bare /> }),
);
const NOTHING_FITS = "Nothing here fits.";

/** The way to what went out before, and back. */
function OutFoot({
  view,
  older,
  count,
}: {
  view: BoardView;
  older: Older;
  /** How many there are. Null as long as nobody knows. */
  count: number | null;
}) {
  const { showsOlder } = view;
  return (
    <>
      <OlderNote older={older} />
      {(showsOlder || count !== 0) && (
        <a
          className="mh-link"
          data-way={"OUT" satisfies Column}
          href={hrefOfBoard({ ...view, showsOlder: !showsOlder })}
        >
          {showsOlder
            ? "Only the last 2 weeks"
            : count === null
              ? "Show older posts"
              : `Show ${count} older`}
        </a>
      )}
    </>
  );
}

export function Board({ place }: { place: Place }) {
  const { posts, older: rest } = useReady();
  const room = useRoom();
  const now = useMinute();
  const isPhone = useIsPhone();
  const [body, width] = useWidth<HTMLDivElement>("px");
  const perRow = isPhone ? 1 : width > 0 && width < SIX ? 3 : 6;
  const chosen = useBoardView(place.search);
  // Typing comes first, and the cards follow.
  const view = useDeferredValue(chosen.view);
  const isFiltered = isFiltering(view);
  const needing = useMemo(() => neededBy(posts, room, now), [posts, room, now]);
  const page = useMemo(
    () => boardOf(posts, room, now, view, needing),
    [posts, room, now, view, needing],
  );
  const { columns, archived, count, needed } = page;

  const wantsAll = needsOlder(view);
  const older = useOlder(
    wantsAll ? 0 : startOf(room.times, recentFrom(now, room)),
  );
  const isAllHere = rest === undefined || rest.since <= 0;

  const moves = useBoardMoves(perRow);
  const { rules, opened, close } = moves;
  /** The card that somebody has used last. It is never behind "Show more". */
  const [spot] = useState(() => spotFor(place, room.me.id));
  const [touched, setTouched] = useState(spot?.id ?? null);
  const area = useRef<HTMLDivElement>(null);
  const [extra, setExtra] = useState<Extra>(spot?.extra ?? {});
  const onMore = useCallback((column: Column, count: number) => {
    setExtra((all) => ({ ...all, [column]: (all[column] ?? 0) + count }));
  }, []);
  useComeBack(room.me.id, area, place, spot, { touched, extra });
  // On a phone the columns lie below each other: it starts where one is needed.
  useStart(
    area,
    isPhone && !spot && !isFiltered
      ? (STEPS.find((step) => needed[step] > 0) ?? null)
      : null,
  );
  function touch({ target }: FocusEvent | PointerEvent) {
    const card = target instanceof Element && target.closest("[data-movable]");
    if (card instanceof HTMLElement) setTouched(card.dataset.movable ?? null);
  }

  useBoardFocus(area, moves, touched);

  const post = opened && posts.find(({ id }) => id === opened.postId);
  const limit = LIMIT[perRow];
  const order = STEPS.map((step) =>
    columns[step].map(({ id }) => id).join(" "),
  ).join("|");
  const nothingFits = isFiltered && count === 0;
  const isDone = view.needsMe && needing.size === 0;

  return (
    <Moving
      rules={rules}
      keys={
        perRow === 3
          ? "The arrow keys choose a column. Enter drops it."
          : "Left and right choose a column. Enter drops it."
      }
      hint="Let go over a column. Each one says what that does."
      places={isPhone ? PLACES : undefined}
    >
      <div
        ref={area}
        className="mh-board-page"
        onKeyDown={onCardKey}
        onFocus={touch}
        onPointerDown={touch}
      >
        <BoardHead
          chosen={chosen}
          page={page}
          needing={needing.size}
          isAllHere={isAllHere}
          isComplete={isAllHere || !wantsAll}
          onEnter={() =>
            focusCard(
              area.current?.querySelector("[data-step] [data-movable]") ??
                area.current?.querySelector("[data-movable]"),
            )
          }
        />
        {view.showsArchived && (
          <Archive
            posts={archived}
            extra={extra.ARCHIVED ?? 0}
            keep={touched}
            onMore={onMore}
            isFiltered={isFiltered}
          />
        )}
        {posts.length === 0 && (
          <EmptyState
            title="Every post starts here"
            action={
              <LinkButton look="solid" href={hrefOf("new")}>
                New post
              </LinkButton>
            }
          >
            As an idea or a draft. Then it goes from left to right: somebody
            reviews it, and once it is approved, it goes out at its slot. The
            pale cards are examples.
          </EmptyState>
        )}
        {isPhone && !nothingFits && (
          <BoardJump columns={columns} needed={needed} />
        )}
        <div ref={body}>
          {nothingFits ? (
            <EmptyState
              title={
                isDone
                  ? "Nothing needs you"
                  : archived.length > 0 && view.showsArchived
                    ? "No other post fits"
                    : older.isHere
                      ? "No post fits"
                      : "No post fits so far"
              }
            >
              {isDone ? (
                "Reviews, changes and missed slots that wait for you show up here, as on the desk."
              ) : archived.length > 0 && view.showsArchived ? (
                "What fits is in the archive, above."
              ) : archived.length > 0 ? (
                <>
                  In the archive,{" "}
                  {archived.length === 1 ? "one does" : `${archived.length} do`}
                  .{" "}
                  <button
                    type="button"
                    className="mh-link"
                    onClick={() => chosen.show({ showsArchived: true })}
                  >
                    Show the archive
                  </button>
                </>
              ) : (
                "Try other words, or fewer filters. Only titles are searched."
              )}
            </EmptyState>
          ) : (
            <Glide order={order} view={hrefOfBoard(view)} className="mh-board">
              {STEPS.map((step) => (
                <BoardColumn
                  key={step}
                  step={step}
                  posts={columns[step]}
                  limit={limit + (extra[step] ?? 0)}
                  keep={touched}
                  onMore={onMore}
                  note={
                    step === "OUT" && !isFiltered && !view.showsOlder
                      ? "last 2 weeks"
                      : undefined
                  }
                  example={posts.length === 0 ? EXAMPLES[step] : undefined}
                  empty={
                    isFiltered
                      ? NOTHING_FITS
                      : step === "OUT" && view.showsOlder
                        ? "Nothing is out yet."
                        : EMPTY[step]
                  }
                >
                  {step === "OUT" && !isFiltered && (
                    <OutFoot
                      view={view}
                      older={older}
                      count={isAllHere ? page.older : null}
                    />
                  )}
                </BoardColumn>
              ))}
            </Glide>
          )}
          {isFiltered && <OlderNote older={older} />}
        </div>
      </div>
      {opened?.kind === "read" && post && (
        <ReadPanel post={post} asks={opened.asks} onClose={close} />
      )}
      {opened?.kind === "sure" && post && (
        <SureDialog post={post} to={opened.to} moves={moves} onClose={close} />
      )}
    </Moving>
  );
}

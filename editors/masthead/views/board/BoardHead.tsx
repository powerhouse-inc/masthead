/** The name of the page, looking for a post, and the archive. */
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { can } from "../../../../lib/roles.js";
import {
  choicesOf,
  isFiltering,
  type BoardPage,
  type Column,
} from "../../lib/board.js";
import { PLAIN_VIEW } from "../../lib/board-view.js";
import { hasLetters, useLetters } from "../../lib/use-letters.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { useIsPhone } from "../../lib/use-width.js";
import { Avatar, Button, ChannelMark, DropZone, Icon } from "../../ui/index.js";
import { FilterMenu } from "./FilterMenu.js";
import type { Chosen } from "./use-board-view.js";

const BUSY = "input, textarea, select, [contenteditable]";
const OPEN = "dialog[open], [role=menu]:popover-open";

/** The key `/` leads to the search from anywhere on the board. */
function useSlash(field: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { target, key, ctrlKey, metaKey, altKey } = event;
      if (key !== "/" || ctrlKey || metaKey || altKey || !hasLetters()) return;
      const app = field.current?.closest(".mh-app");
      const isOurs =
        target === document.body ||
        (target instanceof Element && app?.contains(target));
      if (!isOurs || app?.querySelector(OPEN)) return;
      if (target instanceof Element && target.closest(BUSY)) return;
      event.preventDefault();
      field.current?.focus();
      field.current?.select();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [field]);
}

export function BoardHead({
  chosen: { view, show, type, settle },
  page,
  needing,
  isAllHere,
  isComplete,
  onEnter,
}: {
  chosen: Chosen;
  page: BoardPage;
  /** How many posts need the person who looks. */
  needing: number;
  /** Whether the posts of long ago are loaded. */
  isAllHere: boolean;
  /** Whether all posts are there that can fit. */
  isComplete: boolean;
  /** From the search on to the first card. */
  onEnter: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useSlash(field);
  const isOn = isFiltering(view);
  const { count } = page;
  return (
    <header className="mh-board-head">
      <h1 className="font-mh-head text-mh-h-xl leading-none">Board</h1>
      <div role="search" aria-label="Posts on the board" className="mh-filters">
        <label className="mh-lookup">
          <Icon name="find" />
          <span className="sr-only">Find a title</span>
          <input
            ref={field}
            type="search"
            className="mh-field"
            placeholder="Find a title"
            value={view.find}
            onChange={(event) => type(event.target.value)}
            onBlur={settle}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== "ArrowDown") return;
              event.preventDefault();
              onEnter();
            }}
          />
        </label>
        <Button
          look={view.needsMe ? "solid" : "line"}
          aria-pressed={view.needsMe}
          onClick={() => show({ needsMe: !view.needsMe })}
        >
          Needs me
          {needing > 0 && <span className="mh-count">{needing}</span>}
        </Button>
        <Filters view={view} show={show} />
        <p role="status" className="mh-found">
          {isOn &&
            `${count} ${count === 1 ? "post fits" : "posts fit"}${isComplete ? "" : " so far"}`}
        </p>
        {isOn && (
          <button
            type="button"
            className="mh-link text-mh-sm"
            onClick={() => {
              const { showsArchived, showsOlder } = view;
              show({ ...PLAIN_VIEW, showsArchived, showsOlder });
              field.current?.focus();
            }}
          >
            Show all
          </button>
        )}
      </div>
      <Hint />
      <ArchiveButton
        count={isAllHere ? page.archived.length : null}
        isShown={view.showsArchived}
        onToggle={() => show({ showsArchived: !view.showsArchived })}
      />
    </header>
  );
}

function Filters({ view, show }: Pick<Chosen, "view" | "show">) {
  const { posts } = useReady();
  const room = useRoom();
  const { channels, people, tags } = useMemo(
    () => choicesOf(posts, room),
    [posts, room],
  );
  const nameIn = (choices: typeof tags, id: string | null) =>
    choices.find((choice) => choice.id === id)?.name;
  return (
    <>
      <FilterMenu
        name="Channel"
        all="All channels"
        choices={channels}
        chosen={view.channel}
        chosenName={
          nameIn(channels, view.channel) ?? room.channelName(view.channel ?? "")
        }
        none="There is no channel yet. An admin adds the first one in Integrations."
        startOf={(id) => (
          <ChannelMark moduleId={room.channel(id)?.moduleId ?? id} size="s" />
        )}
        onChoose={(channel) => show({ channel })}
      />
      <FilterMenu
        name="Writer"
        all="Everybody"
        choices={people}
        chosen={view.person}
        chosenName={
          nameIn(people, view.person) ?? room.fullName(view.person ?? "")
        }
        none="Nobody writes here yet."
        startOf={(id) => <Avatar name={room.fullName(id)} />}
        onChoose={(person) => show({ person })}
      />
      <FilterMenu
        name="Tag"
        all="All tags"
        choices={tags}
        chosen={view.tag}
        chosenName={nameIn(tags, view.tag) ?? view.tag ?? ""}
        none="No post has a tag yet. Tags are added in the post."
        onChoose={(tag) => show({ tag })}
      />
    </>
  );
}

function Hint() {
  const letters = useLetters();
  const isPhone = useIsPhone();
  if (isPhone) return null;
  return (
    <p className="mh-board-hint">
      {letters
        ? "Drag a post to its next step, or press M on it."
        : "Drag a post to its next step, or press the arrows on it."}
    </p>
  );
}

/** Opens the archive, and takes the posts that are dropped on it. */
function ArchiveButton({
  count,
  isShown,
  onToggle,
}: {
  /** Null as long as nobody knows. */
  count: number | null;
  isShown: boolean;
  onToggle: () => void;
}) {
  const { me } = useRoom();
  const button = (
    <button
      type="button"
      className="mh-btn"
      data-look="quiet"
      data-way={"ARCHIVED" satisfies Column}
      aria-expanded={isShown}
      onClick={onToggle}
    >
      <Icon name="archive" />
      Archive
      {count !== null && count > 0 && (
        <span className="mh-archive-count">{count}</span>
      )}
    </button>
  );
  return can(me.role, "archive", false) ? (
    <DropZone target="ARCHIVED" className="mh-archive">
      {button}
    </DropZone>
  ) : (
    <div className="mh-archive">{button}</div>
  );
}

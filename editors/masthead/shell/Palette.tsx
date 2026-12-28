/** Ctrl or Cmd+K: every post and every command, two letters away. */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { aiCommandsFor } from "../lib/ai-commands.js";
import {
  commandsFor,
  findCommands,
  IDEA,
  ideaIn,
  isSearch,
  type Command,
} from "../lib/commands.js";
import { useIdeas } from "../lib/use-tray.js";
import { useMinute, useReady, useRoom } from "../lib/use-newsroom.js";
import { useOlder } from "../lib/use-older.js";
import { goTo, usePlace } from "../lib/use-place.js";
import { Modal } from "../ui/Dialog.js";
import { StatusMark } from "../ui/index.js";
import { OlderNote } from "../views/calendar/OlderNote.js";
import { useHost } from "./host.js";
import { IdeaRows } from "./IdeaRows.js";

/** The command that keeps what was typed. */
const SAVE = "save idea";

export function Palette({ onClose }: { onClose: () => void }) {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { extras, isDark, setDark } = useHost();
  const { view, id } = usePlace();
  const open = view === "post" ? posts.find((one) => one.id === id) : undefined;
  const { save, retry, drop, failed, sending } = useIdeas();
  const [query, setQuery] = useState("");
  const typed = useRef("");
  /** Also for whoever waits, and wants to know what is there by then. */
  const fill = (text: string) => {
    typed.current = text;
    setQuery(text);
    setChosen(0);
  };
  const [chosen, setChosen] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  // Once somebody has searched, all posts are here for the next search, too.
  const [wantsAll, setWantsAll] = useState(false);
  if (!wantsAll && isSearch(query)) setWantsAll(true);
  const older = useOlder(wantsAll ? 0 : Infinity);

  const commands = useMemo(
    () => [
      ...(open ? aiCommandsFor(open, room) : []),
      ...commandsFor(posts, room, now),
      { key: "idea", label: "Write down an idea", fill: IDEA },
      {
        key: "theme",
        label: isDark ? "Use the light theme" : "Use the dark theme",
        run: () => setDark(!isDark),
      },
      ...(extras ?? []),
    ],
    [open, posts, room, now, extras, isDark, setDark],
  );
  const found = useMemo(() => {
    const some = findCommands(commands, query);
    const idea = ideaIn(query);
    if (idea === null) return some;
    const { title } = idea;
    const label = `Save “${title}” as an idea`;
    const command: Command = { key: SAVE, label, run: () => undefined };
    return idea.isMeant ? [command, ...some] : [...some, command];
  }, [commands, query]);
  const index = Math.min(chosen, Math.max(0, found.length - 1));
  useEffect(() => {
    list.current
      ?.querySelector("[aria-selected=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [index, found]);

  /**
   * The line is empty at once, for the next idea. The palette closes once this
   * one is safe, unless somebody has gone on typing.
   */
  async function saveIdea() {
    const idea = ideaIn(query);
    if (!idea) return;
    fill(IDEA);
    if ((await save(idea.title)) && typed.current === IDEA) onClose();
  }
  function run(command: Command | undefined) {
    if (!command) return;
    if (command.fill !== undefined) {
      return fill(command.fill);
    }
    if (command.key === SAVE) return void saveIdea();
    // The focus goes back to where it was, and then away from there.
    flushSync(onClose);
    if (command.href !== undefined) goTo(command.href);
    command.run?.();
  }

  return (
    <Modal
      className="mh-dialog mh-palette"
      label="Find or do"
      onClose={onClose}
    >
      <input
        ref={input}
        role="combobox"
        aria-label="Find a post or do something"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          found.length > 0 ? `${listId}${index}` : undefined
        }
        autoComplete="off"
        spellCheck={false}
        placeholder="Find a post or do something"
        className="w-full border-b-[1.5px] border-mh-rule bg-transparent px-5.5 py-4.5 font-mh-head text-[1.625rem] leading-tight outline-none placeholder:text-mh-ink-soft"
        value={query}
        onChange={(event) => fill(event.target.value)}
        onKeyDown={(event) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (step !== undefined && found.length > 0) {
            event.preventDefault();
            setChosen((index + step + found.length) % found.length);
          } else if (event.key === "Enter") {
            event.preventDefault();
            run(found.at(index));
          }
        }}
      />
      <ul
        ref={list}
        id={listId}
        role="listbox"
        aria-label="Found"
        className="max-h-[min(430px,58vh)] overflow-y-auto p-2"
      >
        {found.map((command, place) => (
          <Row
            key={command.key}
            id={`${listId}${place}`}
            command={command}
            isChosen={place === index}
            onChoose={() => run(command)}
          />
        ))}
      </ul>
      {sending.length > 0 && (
        <p role="status" className="px-5.5 pb-4.5 text-mh-ink-soft">
          Saving “{sending[0].title}”
        </p>
      )}
      {failed.length > 0 && (
        <div className="px-5.5 pb-4.5">
          <IdeaRows
            ideas={failed}
            onRetry={({ id, title }) => void retry(id, title)}
            onDrop={({ id }) => drop(id)}
            onDone={() => input.current?.focus()}
          />
        </div>
      )}
      <div className="px-5.5 not-has-[p]:hidden pb-4.5">
        <OlderNote older={older} />
      </div>
      {found.length === 0 && older.isHere && (
        <p role="status" className="px-5.5 pb-4.5">
          Nothing found for “{query}”. Try a word from a headline.
        </p>
      )}
    </Modal>
  );
}

function Row({
  id,
  command: { label, hint, shortcut, status },
  isChosen,
  onChoose,
}: {
  id: string;
  command: Command;
  isChosen: boolean;
  onChoose: () => void;
}) {
  return (
    // The input keeps the focus and has the keys, as in any combobox.
    <li
      id={id}
      role="option"
      aria-selected={isChosen}
      className="mh-option"
      onClick={onChoose}
    >
      {status && <StatusMark status={status} bare />}
      <span dir="auto" className={status ? "mh-hl text-mh-h-sm" : ""}>
        {label}
      </span>
      <span className="ml-auto text-mh-sm whitespace-nowrap">
        {shortcut ? <span className="mh-kbd">{shortcut}</span> : hint}
      </span>
    </li>
  );
}

/** Ctrl or Cmd+K: every post and every command, two letters away. */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  commandsFor,
  findCommands,
  IDEA,
  ideaIn,
  type Command,
} from "../lib/commands.js";
import { useIdea } from "../lib/use-idea.js";
import { useMinute, useReady, useRoom } from "../lib/use-newsroom.js";
import { goTo } from "../lib/use-place.js";
import { Modal } from "../ui/Dialog.js";
import { StatusMark } from "../ui/index.js";
import { useHost } from "./host.js";

/** The command that keeps what was typed. */
const SAVE = "save idea";

export function Palette({ onClose }: { onClose: () => void }) {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { extras, isDark, setDark } = useHost();
  const { text: unsaved, save, isBusy, refused, type } = useIdea("palette");
  // An idea that couldn't be saved is still there.
  const [query, setQuery] = useState(unsaved && `${IDEA}${unsaved}`);
  const [chosen, setChosen] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();

  const commands = useMemo(
    () => [
      ...commandsFor(posts, room, now),
      { key: "idea", label: "Write down an idea", fill: IDEA },
      {
        key: "theme",
        label: isDark ? "Use the light theme" : "Use the dark theme",
        run: () => setDark(!isDark),
      },
      ...(extras ?? []),
    ],
    [posts, room, now, extras, isDark, setDark],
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

  /** It stays open until the idea is safe. */
  async function saveIdea() {
    const idea = ideaIn(query);
    if (idea && (await save(idea.title))) onClose();
  }
  function run(command: Command | undefined) {
    if (!command) return;
    if (command.fill !== undefined) {
      setQuery(command.fill);
      setChosen(0);
      return;
    }
    if (command.key === SAVE) return void saveIdea();
    onClose();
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
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setQuery(event.target.value);
          setChosen(0);
          if (unsaved !== "") type(ideaIn(event.target.value)?.title ?? "");
        }}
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
      {(isBusy || refused !== null) && (
        <p
          role="status"
          className={`px-5.5 pb-4.5 ${refused === null ? "" : "font-semibold text-mh-red"}`}
        >
          {refused ?? "Saving the idea"}
        </p>
      )}
      {found.length === 0 && (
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
      <span className={status ? "mh-hl text-mh-h-sm" : ""}>{label}</span>
      <span className="ml-auto text-mh-sm whitespace-nowrap">
        {shortcut ? <span className="mh-kbd">{shortcut}</span> : hint}
      </span>
    </li>
  );
}

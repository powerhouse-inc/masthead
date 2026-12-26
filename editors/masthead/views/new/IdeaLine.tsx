/** For what isn't a post yet: a line, Enter, and the next one. */
import type { RefObject } from "react";
import { useIdeas } from "../../lib/use-tray.js";
import { useIsPhone } from "../../lib/use-width.js";
import { IdeaRows } from "../../shell/IdeaRows.js";
import { Button, Field } from "../../ui/index.js";

export function IdeaLine({
  input,
  hasKeys,
  isOpen,
  onOpen,
}: {
  input: RefObject<HTMLFormElement | null>;
  /** Whether N brings one here, so that it is said. */
  hasKeys: boolean;
  /** On a phone it begins as a few small words. */
  isOpen: boolean;
  onOpen: () => void;
}) {
  const { line, type, save, retry, drop, failed, sending } = useIdeas();
  const isPhone = useIsPhone();
  if (isPhone && !isOpen && line === "" && failed.length === 0) {
    return (
      <button
        type="button"
        className="mh-link min-h-10.5 text-mh-sm text-mh-ink-soft"
        onClick={onOpen}
      >
        Just an idea?
      </button>
    );
  }
  const waiting = sending.at(0)?.title;
  const placeholder =
    waiting === undefined
      ? `Just an idea? One line, then Enter${hasKeys && !isPhone ? " (N)" : ""}`
      : `Saving “${waiting}”`;
  return (
    <div className="grid w-[min(100%,520px)] gap-2">
      <form
        ref={input}
        className="mh-idea"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const title = line.trim();
          if (title === "") return;
          // Empty at once, for the next one.
          type("");
          void save(title);
        }}
      >
        <Field
          label="Just an idea?"
          hideLabel
          autoComplete="off"
          enterKeyHint="done"
          placeholder={placeholder}
          value={line}
          onChange={(event) => type(event.target.value)}
        />
        <Button type="submit">Save idea</Button>
      </form>
      {failed.length > 0 && (
        <IdeaRows
          ideas={failed}
          onRetry={({ id, title }) => void retry(id, title)}
          onDrop={({ id }) => drop(id)}
          onDone={() => input.current?.querySelector("input")?.focus()}
        />
      )}
    </div>
  );
}

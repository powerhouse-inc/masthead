/** For what isn't a post yet: a line, Enter, and the next one. */
import type { RefObject } from "react";
import { Button, Field } from "../../ui/index.js";
import { useIsPhone } from "../../lib/use-width.js";
import { useIdea } from "../../lib/use-idea.js";

export function IdeaLine({
  input,
  hasKeys,
}: {
  input: RefObject<HTMLFormElement | null>;
  /** Whether N brings one here, so that it is said. */
  hasKeys: boolean;
}) {
  const { text, type, save, isBusy, refused } = useIdea("page");
  const showsKey = !useIsPhone() && hasKeys;
  return (
    <form
      ref={input}
      className="mh-idea"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field
        label="Just an idea?"
        hideLabel
        autoComplete="off"
        enterKeyHint="done"
        placeholder={`Just an idea? One line, then Enter${showsKey ? " (N)" : ""}`}
        value={text}
        error={refused}
        onChange={(event) => type(event.target.value)}
      />
      <span className="self-start">
        <Button type="submit" busy={isBusy} busyLabel="Saving">
          Save idea
        </Button>
      </span>
    </form>
  );
}

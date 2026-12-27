import { useId } from "react";
import { setLetters, useLetters } from "../lib/use-letters.js";
import { Dialog, Switch } from "../ui/index.js";

const ALWAYS = [
  ["Ctrl K", "Find a post or do something"],
  ["Ctrl Z", "Take back what you just did, as long as Undo is offered"],
  ["Ctrl Enter", "In a post, go to what is next, such as the review"],
  ["Arrows", "On the board, go from post to post"],
] as const;
const LETTERS = [
  ["N", "New post. Then Enter, or the number of a preset, to start"],
  ["N N", "Write down an idea"],
  ["D", "Desk"],
  ["C", "Calendar"],
  ["B", "Board"],
  ["I", "Integrations"],
  ["M", "Move the post that has the focus. The arrow keys choose where to"],
  ["/", "Find a title on the board"],
] as const;

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const hasLetters = useLetters();
  const label = useId();
  return (
    <Dialog title="Shortcuts" onClose={onClose}>
      <Keys keys={ALWAYS} />
      <div className="mt-4 mb-3 flex items-center justify-between gap-4 border-t-[1.5px] border-mh-rule pt-4">
        <span id={label} className="font-semibold">
          Single letters
        </span>
        <Switch isOn={hasLetters} onChange={setLetters} labelledBy={label} />
      </div>
      {hasLetters ? (
        <Keys keys={LETTERS} />
      ) : (
        <p className="text-mh-ink-soft">
          Single letters do nothing now, on this device.
        </p>
      )}
      <p className="mt-4 text-mh-sm text-mh-ink-soft">
        On a Mac, use Cmd instead of Ctrl. While you write, letters are letters,
        and Ctrl Z takes back your typing.
      </p>
    </Dialog>
  );
}

const Keys = ({
  keys,
}: {
  keys: readonly (readonly [keys: string, what: string])[];
}) => (
  <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5">
    {keys.map(([press, what]) => (
      <div key={press} className="contents">
        <dt>
          <kbd className="mh-kbd">{press}</kbd>
        </dt>
        <dd>{what}</dd>
      </div>
    ))}
  </dl>
);

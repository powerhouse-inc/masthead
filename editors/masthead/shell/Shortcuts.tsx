import { Dialog } from "../ui/index.js";

const SHORTCUTS = [
  ["Ctrl K", "Find a post or do something"],
  ["N", "New post"],
  ["D", "Desk"],
  ["C", "Calendar"],
  ["B", "Board"],
  ["I", "Integrations"],
  ["Ctrl Z", "Take back what you just did, as long as Undo is offered"],
] as const;

export const Shortcuts = ({ onClose }: { onClose: () => void }) => (
  <Dialog title="Shortcuts" onClose={onClose}>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-2.5">
      {SHORTCUTS.map(([keys, what]) => (
        <div key={keys} className="contents">
          <dt>
            <kbd className="mh-kbd">{keys}</kbd>
          </dt>
          <dd>{what}</dd>
        </div>
      ))}
    </dl>
    <p className="mt-4 text-mh-sm text-mh-ink-soft">
      On a Mac, use Cmd instead of Ctrl. While you write, letters are letters,
      and Ctrl Z takes back your typing.
    </p>
  </Dialog>
);

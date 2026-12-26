import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useHold } from "./use-hold.js";
import {
  arrive,
  lastUndo,
  nextUndo,
  onNextPost,
  type Said,
  type Shown,
  type Toast,
} from "./toast-list.js";

export type { Toast };

interface Toaster {
  say: (toast: Toast) => void;
  /** Does what the last toast's Undo does. False if there is none. */
  undoLast: () => boolean;
  /** Another post is open: takes away what only said something. */
  moveOn: () => void;
}

const ToasterContext = createContext<Toaster | null>(null);

export function useToaster(): Toaster {
  const toaster = useContext(ToasterContext);
  if (!toaster) throw new Error("useToaster needs a <ToastProvider>.");
  return toaster;
}

const SHOWN_FOR = 8000;
/** So long after one has gone, a click or a tap on Undo does nothing. */
const DOUBLE = 400;

/**
 * Says what has just happened, at the bottom left, the latest at the bottom. What
 * comes while the others are held goes on top.
 * Give it a `key` of the person: nobody sees or takes back what another did.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [said, setSaid] = useState<Said>({ shown: [], waiting: [] });
  const { shown } = said;
  /** Also between two drawings, for two things said at once. */
  const current = useRef(said);
  const count = useRef(0);

  const { isHeld, box, on, passFocus } = useHold(shown);

  const show = useCallback((next: Said) => {
    current.current = next;
    setSaid(next);
  }, []);
  useLayoutEffect(() => {
    const next = arrive(current.current, isHeld);
    if (next !== current.current) show(next);
  }, [said, isHeld, show]);
  const say = useCallback(
    (toast: Toast) => {
      const { shown, waiting } = current.current;
      const next = { ...toast, id: ++count.current };
      show({ shown, waiting: [...waiting, next] });
    },
    [show],
  );
  /** When the last one went, and the next one took its place. */
  const closedAt = useRef(-Infinity);
  const close = useCallback(
    (id: number, isByKey = false) => {
      closedAt.current = performance.now();
      const { shown, waiting } = current.current;
      // Only who got there by keys goes on to the next one, and sees it.
      passFocus(id, isByKey ? nextUndo(shown, id) : null, isByKey);
      const others = (toast: Shown) => toast.id !== id;
      show({ shown: shown.filter(others), waiting: waiting.filter(others) });
    },
    [show, passFocus],
  );
  const takeBack = useCallback(
    ({ id, undo }: Shown, isByKey: boolean) => {
      // The second press of a double click is meant for the one before.
      const isDouble = performance.now() - closedAt.current < DOUBLE;
      if (isDouble && !isByKey) return;
      close(id, isByKey);
      undo?.();
    },
    [close],
  );
  const undoLast = useCallback(() => {
    // Also what still waits: it is what was done last.
    const { shown, waiting } = current.current;
    const last = lastUndo([...shown, ...waiting]);
    if (last) takeBack(last, true);
    return last !== null;
  }, [takeBack]);
  const moveOn = useCallback(() => {
    const next = onNextPost(current.current);
    if (next !== current.current) show(next);
  }, [show]);
  const toaster = useMemo(
    () => ({ say, undoLast, moveOn }),
    [say, undoLast, moveOn],
  );

  return (
    <ToasterContext value={toaster}>
      {children}
      <div
        className="mh-toasts"
        role="status"
        // Only what is new is read out, and not all of it again.
        aria-atomic="false"
        ref={box}
        {...on}
      >
        {shown.map((toast) => (
          <ToastRow
            key={toast.id}
            toast={toast}
            isHeld={isHeld}
            onClose={close}
            onUndo={takeBack}
          />
        ))}
      </div>
    </ToasterContext>
  );
}

function ToastRow({
  toast,
  isHeld,
  onClose,
  onUndo,
}: {
  toast: Shown;
  isHeld: boolean;
  onClose: (id: number, isByKey?: boolean) => void;
  onUndo: (toast: Shown, isByKey: boolean) => void;
}) {
  const { id, text, undo, link, isRefusal } = toast;
  // Nobody has to hurry: all stay where they are while the pointer or the focus
  // is on one of them.
  useEffect(() => {
    if (isRefusal || isHeld) return;
    const timer = setTimeout(() => onClose(id), SHOWN_FOR);
    return () => clearTimeout(timer);
  }, [id, isRefusal, isHeld, onClose]);
  return (
    <div
      className="mh-toast"
      data-id={id}
      role={isRefusal ? "alert" : undefined}
      data-kind={isRefusal ? "refusal" : undefined}
    >
      <span>{text}</span>
      {undo && (
        <button
          type="button"
          onClick={({ detail }) => onUndo(toast, detail === 0)}
        >
          Undo
        </button>
      )}
      {link && (
        <a href={link.href} onClick={({ detail }) => onClose(id, detail === 0)}>
          {link.label}
        </a>
      )}
      {isRefusal && (
        <button
          type="button"
          onClick={({ detail }) => onClose(id, detail === 0)}
        >
          Close
        </button>
      )}
    </div>
  );
}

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
  isAnother,
  lastUndo,
  nextUndo,
  type Said,
  type Shown,
  type Toast,
} from "./toast-list.js";

export type { Toast };

interface Toaster {
  say: (toast: Toast) => void;
  /** Does what the last toast's Undo does. False if there is none. */
  undoLast: () => boolean;
}

const ToasterContext = createContext<Toaster | null>(null);

export function useToaster(): Toaster {
  const toaster = useContext(ToasterContext);
  if (!toaster) throw new Error("useToaster needs a <ToastProvider>.");
  return toaster;
}

const SHOWN_FOR = 8000;

/**
 * Says what has just happened, at the bottom left, the latest at the bottom. What
 * comes while the others are held goes on top.
 * It is meant for `person`, and goes when another one takes over.
 */
export function ToastProvider({
  person = null,
  children,
}: {
  person?: string | null;
  children: ReactNode;
}) {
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
  /** The last one who was there. */
  const last = useRef(person);
  useLayoutEffect(() => {
    if (person === null) return;
    if (isAnother(last.current, person)) show({ shown: [], waiting: [] });
    last.current = person;
  }, [person, show]);
  useLayoutEffect(() => {
    const next = arrive(current.current, isHeld);
    if (next !== current.current) show(next);
  }, [said, isHeld, show]);
  const say = useCallback(
    (toast: Toast) => {
      // What ends only now was begun by the one who was there before.
      if (isAnother(person, last.current)) return;
      const { shown, waiting } = current.current;
      const next = { ...toast, id: ++count.current };
      show({ shown, waiting: [...waiting, next] });
    },
    [show, person],
  );
  const close = useCallback(
    (id: number, isByKey = false) => {
      const { shown, waiting } = current.current;
      // Only who got there by keys goes on to the next one, and sees it.
      passFocus(id, isByKey ? nextUndo(shown, id) : null);
      const others = (toast: Shown) => toast.id !== id;
      show({ shown: shown.filter(others), waiting: waiting.filter(others) });
    },
    [show, passFocus],
  );
  const takeBack = useCallback(
    ({ id, undo }: Shown, isByKey: boolean) => {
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
  const toaster = useMemo(() => ({ say, undoLast }), [say, undoLast]);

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

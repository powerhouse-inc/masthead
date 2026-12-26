import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useHold } from "./use-hold.js";
import {
  lastUndo,
  nextUndo,
  withToast,
  type Shown,
  type Toast,
} from "./toast-list.js";

export type { Toast };

interface Toaster {
  say: (toast: Toast) => void;
  /** Does what the visible toast's Undo does. False if there is none. */
  undoLast: () => boolean;
}

const ToasterContext = createContext<Toaster | null>(null);

export function useToaster(): Toaster {
  const toaster = useContext(ToasterContext);
  if (!toaster) throw new Error("useToaster needs a <ToastProvider>.");
  return toaster;
}

const SHOWN_FOR = 8000;

/** Says what has just happened, the latest at the bottom, at the bottom left. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<readonly Shown[]>([]);
  /** Also between two drawings, for two things said at once. */
  const current = useRef(shown);
  const count = useRef(0);

  const { isHeld, box, on, passFocus } = useHold(shown);

  const show = useCallback((next: readonly Shown[]) => {
    current.current = next;
    setShown(next);
  }, []);
  const say = useCallback(
    (toast: Toast) => show(withToast(current.current, toast, ++count.current)),
    [show],
  );
  const close = useCallback(
    (id: number) => {
      passFocus(id, nextUndo(current.current, id));
      show(current.current.filter((toast) => toast.id !== id));
    },
    [show, passFocus],
  );
  const takeBack = useCallback(
    ({ id, undo }: Shown) => {
      close(id);
      undo?.();
    },
    [close],
  );
  const undoLast = useCallback(() => {
    const last = lastUndo(current.current);
    if (last) takeBack(last);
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
  onClose: (id: number) => void;
  onUndo: (toast: Shown) => void;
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
        <button type="button" onClick={() => onUndo(toast)}>
          Undo
        </button>
      )}
      {link && (
        <a href={link.href} onClick={() => onClose(id)}>
          {link.label}
        </a>
      )}
      {isRefusal && (
        <button type="button" onClick={() => onClose(id)}>
          Close
        </button>
      )}
    </div>
  );
}

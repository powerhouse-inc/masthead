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

export interface Toast {
  text: string;
  /** Takes it back. Leave it out where that isn't possible. */
  undo?: () => void;
  /** Where to go on from here. */
  link?: { label: string; href: string };
  /** Something wasn't done, and the text says why. It stays until closed. */
  isRefusal?: boolean;
}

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

/** Says what has just happened, one thing at a time, at the bottom left. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<(Toast & { id: number }) | null>(null);
  const [isHeld, setHeld] = useState(false);
  const current = useRef(toast);
  const count = useRef(0);

  const show = useCallback((next: Toast | null) => {
    count.current += 1;
    current.current = next && { ...next, id: count.current };
    setToast(current.current);
    setHeld(false);
  }, []);
  const undoLast = useCallback(() => {
    const undo = current.current?.undo;
    if (undo === undefined) return false;
    show(null);
    undo();
    return true;
  }, [show]);
  const toaster = useMemo(() => ({ say: show, undoLast }), [show, undoLast]);

  // Nobody has to hurry: it stays while the pointer or the focus is on it.
  useEffect(() => {
    if (toast === null || toast.isRefusal || isHeld) return;
    const timer = setTimeout(() => show(null), SHOWN_FOR);
    return () => clearTimeout(timer);
  }, [toast, isHeld, show]);

  return (
    <ToasterContext value={toaster}>
      {children}
      <div className="mh-toasts" role="status">
        {toast && (
          <div
            key={toast.id}
            className="mh-toast"
            role={toast.isRefusal ? "alert" : undefined}
            data-kind={toast.isRefusal ? "refusal" : undefined}
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
          >
            <span>{toast.text}</span>
            {toast.undo && (
              <button type="button" onClick={undoLast}>
                Undo
              </button>
            )}
            {toast.link && (
              <a href={toast.link.href} onClick={() => show(null)}>
                {toast.link.label}
              </a>
            )}
            {toast.isRefusal && (
              <button type="button" onClick={() => show(null)}>
                Close
              </button>
            )}
          </div>
        )}
      </div>
    </ToasterContext>
  );
}

/** One more question before something that can't be taken back. */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "./Button.js";
import { Dialog } from "./Dialog.js";

export interface Question {
  title: string;
  /** A paragraph each. */
  says: readonly string[];
  /** Below them, such as the posts that it is about. */
  more?: ReactNode;
  /** What the button says that goes on. */
  yes: string;
}

/** Ends in whether somebody wants it. */
type Ask = (question: Question) => Promise<boolean>;

const SureContext = createContext<Ask | null>(null);

export function useSure(): Ask {
  const ask = useContext(SureContext);
  if (!ask) throw new Error("useSure needs a <SureProvider>.");
  return ask;
}

export function SureProvider({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<Question | null>(null);
  const answer = useRef<(isWanted: boolean) => void>(undefined);
  const ask = useCallback<Ask>((question) => {
    // Nobody can answer the one before any more.
    answer.current?.(false);
    setAsked(question);
    return new Promise((resolve) => (answer.current = resolve));
  }, []);
  const close = useCallback((isWanted: boolean) => {
    setAsked(null);
    answer.current?.(isWanted);
    answer.current = undefined;
  }, []);
  // A link in it, or the browser's Back, leads away from the question: that is
  // no yes.
  useEffect(() => {
    const leave = () => close(false);
    window.addEventListener("hashchange", leave);
    return () => window.removeEventListener("hashchange", leave);
  }, [close]);
  return (
    <SureContext value={ask}>
      {children}
      {asked && (
        <Dialog title={asked.title} onClose={() => close(false)}>
          <div className="grid gap-2">
            {asked.says.map((text) => (
              <p key={text}>{text}</p>
            ))}
            {asked.more}
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button look="solid" onClick={() => close(true)}>
              {asked.yes}
            </Button>
            <Button onClick={() => close(false)}>Cancel</Button>
          </div>
        </Dialog>
      )}
    </SureContext>
  );
}

/** Before a change takes an approval back, somebody has to want that. */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { PostDoc } from "../../lib/newsroom.js";
import { slotOf } from "../../lib/standing.js";
import { useMounted } from "../../lib/use-mounted.js";
import { useLatest, useMinute, useRoom } from "../../lib/use-newsroom.js";
import { Button, Dialog } from "../../ui/index.js";

/** `leave` is for whoever has to know that somebody didn’t want it. */
type Ask = (act: () => void, leave?: () => void) => void;
interface Asking {
  ask: Ask;
  /** Whether this post is still on the screen, so that one can be asked. */
  isOpen: (postId: string) => boolean;
}
const AskContext = createContext<Asking>({
  ask: (act) => act(),
  isOpen: () => false,
});

/**
 * Runs it at once, or after a question if the post is approved. It looks at the
 * moment when it is called: an Undo has it from before a colleague’s approval.
 */
export const useAskFirst = (): Ask => useContext(AskContext).ask;
export const useIsAskable = () => useContext(AskContext).isOpen;

export function AskFirst({
  post,
  children,
}: {
  post: PostDoc;
  children: ReactNode;
}) {
  const [asked, setAsked] = useState<{
    act: () => void;
    leave?: () => void;
  } | null>(null);
  const latest = useLatest();
  const isMounted = useMounted();
  const { id } = post;
  const asking = useMemo<Asking>(
    () => ({
      ask(act, leave) {
        const now = latest();
        const isApproved =
          now.status === "ready" &&
          now.posts.find((one) => one.id === id)?.state.status === "APPROVED";
        if (isApproved) setAsked({ act, leave });
        else act();
      },
      isOpen: (postId) => isMounted() && postId === id,
    }),
    [latest, isMounted, id],
  );
  const { times } = useRoom();
  const now = useMinute();
  const at = slotOf(post.state);
  const close = () => setAsked(null);
  /** If the question goes with its screen, that is a no as well. */
  const open = useRef(asked);
  useEffect(() => {
    open.current = asked;
  }, [asked]);
  useEffect(() => () => open.current?.leave?.(), []);
  const leave = () => {
    asked?.leave?.();
    close();
  };
  return (
    <AskContext value={asking}>
      {children}
      {asked && (
        <Dialog title="This takes the approval back" onClose={leave}>
          <p>
            The post is approved
            {at !== null &&
              at > now &&
              ` and goes out ${times.whenAt(at, now)}`}
            . With this change, somebody has to approve it again first
            {at !== null && ", or it misses its slot"}.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button
              look="solid"
              onClick={() => {
                close();
                asked.act();
              }}
            >
              Change it
            </Button>
            <Button onClick={leave}>Leave it as it is</Button>
          </div>
        </Dialog>
      )}
    </AskContext>
  );
}

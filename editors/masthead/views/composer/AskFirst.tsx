/** Before a change takes an approval back, somebody has to want that. */
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import type { PostDoc } from "../../lib/newsroom.js";
import { slotOf } from "../../lib/standing.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { Button, Dialog } from "../../ui/index.js";

/** `leave` is for whoever has to know that somebody didn’t want it. */
type Ask = (act: () => void, leave?: () => void) => void;
const AskContext = createContext<Ask>((act) => act());

/** Runs it at once, or after a question if the post is approved. */
export const useAskFirst = (): Ask => useContext(AskContext);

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
  const isApproved = post.state.status === "APPROVED";
  const ask = useCallback<Ask>(
    (act, leave) => (isApproved ? setAsked({ act, leave }) : act()),
    [isApproved],
  );
  const { times } = useRoom();
  const now = useMinute();
  const at = slotOf(post.state);
  const close = () => setAsked(null);
  const leave = () => {
    asked?.leave?.();
    close();
  };
  return (
    <AskContext value={ask}>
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

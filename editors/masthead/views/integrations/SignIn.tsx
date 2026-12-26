/** The second half of connecting: the person signs in at the service itself. */
import { useEffect, useState } from "react";
import { Button } from "../../ui/index.js";
import { Trouble } from "./Trouble.js";
import type { Connecting } from "./use-connect.js";

export function SignIn({
  serviceName,
  connecting: { channel, reason, problem, isBusy, signIn, test },
  onKeys,
}: {
  serviceName: string;
  connecting: Connecting;
  /** Leads to the form. */
  onKeys: () => void;
}) {
  const [isAway, setAway] = useState(false);
  // Whoever comes back to this tab has most likely signed in.
  useEffect(() => {
    if (!isAway) return;
    const look = () => void test();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [isAway, test]);

  const account = channel?.accountLabel;
  return (
    <div className="grid gap-4">
      <h3 className="mh-hl text-mh-h-md">
        {account ? "Sign in again" : `Now sign in at ${serviceName}`}
      </h3>
      <Trouble text={reason} />
      <p>
        {account && `It was connected as ${account}. `}
        Sign in at {serviceName} as the account that is to post, and allow
        Masthead to. Nothing is posted.
      </p>
      {isAway && (
        <p role="status">
          {serviceName} is open in another tab. Once you have signed in there,
          come back here.
        </p>
      )}
      <Trouble text={problem} />
      <div className="flex flex-wrap items-start gap-2">
        {isAway && (
          <Button
            look="solid"
            busy={isBusy}
            busyLabel={`Asking ${serviceName}`}
            onClick={() => void test()}
          >
            I have signed in
          </Button>
        )}
        <Button
          look={isAway ? "line" : "solid"}
          icon="out"
          busy={isBusy && !isAway}
          onClick={() =>
            void signIn().then((isOpen) => isOpen && setAway(true))
          }
        >
          {isAway ? "Open it again" : `Sign in at ${serviceName}`}
        </Button>
        <Button look="quiet" onClick={onKeys}>
          Connect it again with keys
        </Button>
      </div>
    </div>
  );
}

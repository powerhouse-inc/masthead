/** The second half of connecting: the person signs in at the service itself. */
import { useEffect, useState } from "react";
import { Button } from "../../ui/index.js";
import { Trouble } from "./Trouble.js";
import type { Connecting } from "./use-connect.js";

export function SignIn({
  serviceName,
  connecting: { channel, check, problem, isBusy, signIn, test },
  onOtherKeys,
}: {
  serviceName: string;
  connecting: Connecting;
  onOtherKeys: () => void;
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
      <p>
        {account
          ? `${serviceName} has ended the sign-in as ${account}. Your app’s keys are still there, so you only have to sign in.`
          : check?.signIn
            ? `Your keys are saved. Sign in as the account that is to post, and allow Masthead to.`
            : `Sign in as the account that is to post, and allow Masthead to.`}{" "}
        Nothing is posted.
      </p>
      <Trouble text={problem} />
      {isAway && (
        <p role="status">
          {serviceName} is open in another tab. Once you have signed in there,
          come back here.
        </p>
      )}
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
        <Button look="quiet" onClick={onOtherKeys}>
          Use other keys
        </Button>
      </div>
    </div>
  );
}

/** A channel that was connected and gets nothing now: what is wrong with it. */
import { useEffect, useRef } from "react";
import { Trouble } from "./Trouble.js";
import type { Connecting } from "./use-connect.js";

/**
 * Tries the connection when somebody opens a channel that needs a person, since
 * only the server knows why. Whoever types keys here hears it anyway.
 */
export function useReason({ channel, test }: Connecting) {
  const isBroken = channel?.connectionState === "NEEDS_RECONNECT";
  const wasBroken = useRef(isBroken);
  useEffect(() => {
    if (wasBroken.current) void test();
    wasBroken.current = false;
  }, [test]);
}

export function Broken({
  serviceName,
  connecting: { channel, check, reason, isBusy },
}: {
  serviceName: string;
  connecting: Connecting;
}) {
  if (reason === null) {
    return check === null && isBusy ? (
      <p role="status" className="text-mh-ink-soft">
        Asking {serviceName} what is wrong
      </p>
    ) : null;
  }
  return (
    <div className="grid gap-3">
      <h3 className="mh-hl text-mh-h-md">Connect it again</h3>
      <Trouble text={reason} />
      {channel?.accountLabel && (
        <p>
          It was connected as {channel.accountLabel}. Take the same account, or
          posts go elsewhere from now on.
        </p>
      )}
    </div>
  );
}

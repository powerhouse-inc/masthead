/** Why nothing can be decided at this moment: there may be news. */
import type { Ready } from "./newsroom.js";

type Seen = Pick<Ready, "online" | "asOf">;

/**
 * Null once the server has answered since the page was opened, somebody came
 * back to it, or the connection was lost. Until then what is on the screen may
 * be old, and nobody submits, approves, moves or publishes it.
 */
export const whyWait = ({ online, asOf }: Seen): string | null =>
  !online
    ? "You are offline. It works again once the connection is back."
    : asOf !== undefined
      ? "Masthead is looking for news first."
      : null;

/** The same for moving a post. */
export const whyStill = (ready: Seen): string | null =>
  ready.online
    ? whyWait(ready)
    : "You are offline. You can move posts once the connection is back.";

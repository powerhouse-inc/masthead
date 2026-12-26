/**
 * The newsroom in Connect. It knows who is signed in. The rest comes with the
 * API: then this gets the publication, the posts and `actions` from the
 * Switchboard, and no view changes.
 */
import {
  openRenown,
  showPHModal,
  useLoginStatus,
  useRenownLoginMethods,
  useUser,
} from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
import type { Newsroom, Snapshot } from "./newsroom.js";

const MISSING = [
  "This version of Masthead isn’t connected to the Switchboard yet. Update the package once a newer version is out.",
];

/** One that never changes. */
const showing = (snapshot: Snapshot): Newsroom => ({
  snapshot: () => snapshot,
  subscribe: () => () => undefined,
});

export function useConnectNewsroom(): Newsroom {
  const user = useUser();
  const status = useLoginStatus();
  const hasMethods = useRenownLoginMethods().length > 0;
  const isSettling =
    status === undefined || status === "loading" || status === "checking";
  const address = user?.address;

  return useMemo(() => {
    if (address) {
      const retry = () => window.location.reload();
      return showing({ status: "not-ready", missing: MISSING, retry });
    }
    if (isSettling) return showing({ status: "loading" });
    return showing({
      status: "signed-out",
      // As Connect's own button: in the page where it can, else at Renown.
      signIn: () =>
        hasMethods ? showPHModal({ type: "login" }) : openRenown(),
    });
  }, [address, isSettling, hasMethods]);
}

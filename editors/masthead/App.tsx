/** Masthead. Where its data comes from and where it runs is handed in. */
import { useEffect } from "react";
import type { Newsroom, Snapshot } from "./lib/newsroom.js";
import { PlaceProvider } from "./lib/use-place.js";
import { ReadyProvider, useSnapshot } from "./lib/use-newsroom.js";
import { RunProvider } from "./lib/use-run.js";
import { PHONE, PhoneContext, useWidth } from "./lib/use-width.js";
import { cameTo } from "./lib/whose.js";
import { Gate } from "./shell/Gate.js";
import { HostContext, type Host } from "./shell/host.js";
import { Shell } from "./shell/Shell.js";
import { loadFonts } from "./ui/fonts.js";
import { ToastProvider } from "./ui/Toasts.js";

export interface AppProps {
  newsroom: Newsroom;
  host: Host;
}

/**
 * Whose words the page holds. For somebody else, everything below is made anew,
 * so that nobody sees what another person has typed, a key least of all, or can
 * take back what they did.
 */
const personAt = (snapshot: Snapshot): string =>
  snapshot.status === "ready"
    ? `${snapshot.publication.id} ${snapshot.me.id}`
    : "nobody";

export function App({ newsroom, host }: AppProps) {
  const snapshot = useSnapshot(newsroom);
  const [root, width] = useWidth<HTMLDivElement>("px");
  useEffect(() => void loadFonts(), []);
  // Before anything below reads the address.
  if (snapshot.status === "ready") cameTo(snapshot.me.id);
  return (
    <div ref={root} className="mh">
      <div className="mh-app">
        <HostContext value={host}>
          <PhoneContext value={width > 0 && width <= PHONE}>
            <ToastProvider key={personAt(snapshot)}>
              {snapshot.status === "ready" ? (
                <PlaceProvider>
                  <ReadyProvider newsroom={newsroom} ready={snapshot}>
                    <RunProvider>
                      <Shell root={root} />
                    </RunProvider>
                  </ReadyProvider>
                </PlaceProvider>
              ) : (
                <Gate snapshot={snapshot} />
              )}
            </ToastProvider>
          </PhoneContext>
        </HostContext>
      </div>
    </div>
  );
}

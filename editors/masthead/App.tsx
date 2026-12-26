/** Masthead. Where its data comes from and where it runs is handed in. */
import { useEffect, useRef } from "react";
import type { Newsroom } from "./lib/newsroom.js";
import { forgetPeople } from "./lib/sign-out.js";
import { PlaceProvider } from "./lib/use-place.js";
import { ReadyProvider, useSnapshot } from "./lib/use-newsroom.js";
import { RunProvider } from "./lib/use-run.js";
import { PHONE, PhoneContext, useWidth } from "./lib/use-width.js";
import { Gate } from "./shell/Gate.js";
import { HostContext, type Host } from "./shell/host.js";
import { Shell } from "./shell/Shell.js";
import { loadFonts } from "./ui/fonts.js";
import { DraftsProvider } from "./views/composer/drafts.js";
import { ToastProvider } from "./ui/Toasts.js";

export interface AppProps {
  newsroom: Newsroom;
  host: Host;
}

export function App({ newsroom, host }: AppProps) {
  const snapshot = useSnapshot(newsroom);
  const [root, width] = useWidth<HTMLDivElement>("px");
  useEffect(() => void loadFonts(), []);
  const { status } = snapshot;
  const wasReady = useRef(false);
  useEffect(() => {
    // What is kept here is only for whoever typed it.
    if (status === "signed-out" && wasReady.current) {
      forgetPeople(localStorage, sessionStorage);
    }
    wasReady.current = status === "ready";
  }, [status]);
  return (
    <div ref={root} className="mh">
      <div className="mh-app">
        <HostContext value={host}>
          <PhoneContext value={width > 0 && width <= PHONE}>
            <ToastProvider>
              {snapshot.status === "ready" ? (
                <PlaceProvider>
                  <ReadyProvider newsroom={newsroom} ready={snapshot}>
                    <RunProvider>
                      <DraftsProvider key={snapshot.me.id} newsroom={newsroom}>
                        <Shell root={root} />
                      </DraftsProvider>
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

/** Masthead. Where its data comes from and where it runs is handed in. */
import { useEffect, useState } from "react";
import { forTheTab, onDevice } from "./lib/device.js";
import type { Newsroom } from "./lib/newsroom.js";
import { personIsHere, personLeft } from "./lib/sign-out.js";
import { PlaceProvider } from "./lib/use-place.js";
import { ReadyProvider, useSnapshot } from "./lib/use-newsroom.js";
import { RunProvider } from "./lib/use-run.js";
import { PHONE, PhoneContext, useWidth } from "./lib/use-width.js";
import { Gate } from "./shell/Gate.js";
import { HostContext, type Host } from "./shell/host.js";
import { Shell } from "./shell/Shell.js";
import { loadFonts } from "./ui/fonts.js";
import { DraftsProvider } from "./views/composer/drafts.js";
import { isPageOpen } from "./views/composer/keeper.js";
import { LeftWords } from "./views/composer/LeftWords.js";
import { ToastProvider } from "./ui/Toasts.js";

export interface AppProps {
  newsroom: Newsroom;
  host: Host;
}

export function App({ newsroom, host }: AppProps) {
  const snapshot = useSnapshot(newsroom);
  const [root, width] = useWidth<HTMLDivElement>("px");
  useEffect(() => void loadFonts(), []);
  const here = snapshot.status === "ready" ? snapshot.me.id : null;
  const isOut = snapshot.status === "signed-out";
  /** Who was here last. Their words are still theirs while nobody is. */
  const [person, setPerson] = useState(here);
  if (here !== null && here !== person) setPerson(here);
  useEffect(() => {
    for (const storage of [onDevice, forTheTab]) {
      if (here !== null) {
        void personIsHere(storage, here, Date.now(), isPageOpen);
      } else if (isOut && person !== null) {
        personLeft(storage, person, Date.now());
      }
    }
  }, [here, isOut, person]);
  return (
    <div ref={root} className="mh">
      <div className="mh-app">
        <HostContext value={host}>
          <PhoneContext value={width > 0 && width <= PHONE}>
            <ToastProvider person={here}>
              <DraftsProvider key={person} newsroom={newsroom}>
                {snapshot.status === "ready" ? (
                  <PlaceProvider>
                    <ReadyProvider newsroom={newsroom} ready={snapshot}>
                      <RunProvider>
                        <LeftWords />
                        <Shell root={root} />
                      </RunProvider>
                    </ReadyProvider>
                  </PlaceProvider>
                ) : (
                  <Gate snapshot={snapshot} />
                )}
              </DraftsProvider>
            </ToastProvider>
          </PhoneContext>
        </HostContext>
      </div>
    </div>
  );
}

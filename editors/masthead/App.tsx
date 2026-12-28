/** Masthead. Where its data comes from and where it runs is handed in. */
import { useEffect, useState } from "react";
import { forTheTab, onDevice } from "./lib/device.js";
import { formAt } from "./lib/frame.js";
import type { Newsroom, Snapshot } from "./lib/newsroom.js";
import { personIsHere, personLeft } from "./lib/sign-out.js";
import { PlaceProvider } from "./lib/use-place.js";
import { ReadyProvider, useSnapshot } from "./lib/use-newsroom.js";
import { RunProvider } from "./lib/use-run.js";
import {
  ColumnsContext,
  PHONE,
  PhoneContext,
  THREE_COLUMNS,
  useWidth,
} from "./lib/use-width.js";
import { cameTo } from "./lib/whose.js";
import { Gate } from "./shell/Gate.js";
import { HostContext, type Host } from "./shell/host.js";
import { Shell } from "./shell/Shell.js";
import { loadFonts } from "./ui/fonts.js";
import { AiNews } from "./views/composer/ai/AiNews.js";
import { DraftsProvider } from "./views/composer/drafts.js";
import { isPageOpen } from "./views/composer/keeper.js";
import { LeftWords } from "./views/composer/LeftWords.js";
import { SureProvider } from "./ui/Sure.js";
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
  const [root, whole] = useWidth<HTMLDivElement>("px");
  /** What the frame leaves the screens. They go by this, and by nothing else. */
  const [page, width] = useWidth<HTMLDivElement>("px");
  const form = formAt(whole);
  /** Beside the page: the sidebar is drawn there, by the shell. */
  const [side, setSide] = useState<HTMLElement | null>(null);
  useEffect(() => void loadFonts(), []);
  // Before anything below reads the address.
  if (snapshot.status === "ready") cameTo(snapshot.me.id);
  const here = snapshot.status === "ready" ? snapshot.me.id : null;
  const isOut = snapshot.status === "signed-out";
  /** Who was here last. Their words are still theirs while nobody is. */
  const [person, setPerson] = useState(here);
  if (here !== null && here !== person) setPerson(here);
  const at = personAt(snapshot);
  const ready = snapshot.status === "ready" ? snapshot : null;
  useEffect(() => {
    for (const storage of [onDevice, forTheTab]) {
      if (here !== null) {
        void personIsHere(storage, here, Date.now(), isPageOpen);
      } else if (isOut && person !== null) {
        personLeft(storage, person, Date.now());
      }
    }
  }, [here, isOut, person]);
  // Nobody is told to do what they can't get at any more.
  const isClosed = here === null && snapshot.status !== "loading";
  const { tellNeeds } = host;
  useEffect(() => {
    if (isClosed) tellNeeds?.(0);
  }, [isClosed, tellNeeds]);
  return (
    <div ref={root} className="mh" data-form={form}>
      {/* For a click beside everything: see `lib/focus.ts`. */}
      <div className="mh-frame" tabIndex={-1}>
        <div ref={setSide} className="contents" />
        <div ref={page} className="mh-beside">
          <div className="mh-app" tabIndex={-1}>
            <HostContext value={host}>
              <PhoneContext value={width > 0 && width <= PHONE}>
                <ColumnsContext value={width > THREE_COLUMNS}>
                  <DraftsProvider newsroom={newsroom} ready={ready}>
                    <ToastProvider key={at}>
                      {snapshot.status === "ready" ? (
                        <PlaceProvider>
                          <ReadyProvider newsroom={newsroom} ready={snapshot}>
                            <RunProvider>
                              <SureProvider>
                                <LeftWords />
                                <AiNews />
                                <Shell root={root} side={side} form={form} />
                              </SureProvider>
                            </RunProvider>
                          </ReadyProvider>
                        </PlaceProvider>
                      ) : (
                        <Gate snapshot={snapshot} />
                      )}
                    </ToastProvider>
                  </DraftsProvider>
                </ColumnsContext>
              </PhoneContext>
            </HostContext>
          </div>
        </div>
      </div>
    </div>
  );
}

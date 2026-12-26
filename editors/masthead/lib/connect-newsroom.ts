/**
 * The newsroom in Connect: one for each person and publication, on the
 * Switchboard that the open drive comes from. When somebody else signs in, or
 * another drive opens, there is a new one, which knows nothing of the last.
 */
import {
  getPHStore,
  getSwitchboardBaseFromChannelUrl,
  openRenown,
  showPHModal,
  useLoginStatus,
  useRenownLoginMethods,
  useSelectedDriveSafe,
  useSwitchboards,
  useUser,
} from "@powerhousedao/reactor-browser";
import { useEffect, useMemo, useState } from "react";
import { modules } from "../../../integrations/registry.js";
import { bringBackLink } from "./first-link.js";
import { measureFile, pageAttention, putFile } from "./live/browser.js";
import { createKeeping, tidyCopies } from "./live/kept-copy.js";
import { createLiveNewsroom } from "./live/live-newsroom.js";
import { deskAt } from "./live/renown-desk.js";
import { indexedShelf } from "./live/shelf.js";
import { findSwitchboard } from "./live/which-switchboard.js";
import type { Newsroom, Snapshot } from "./newsroom.js";

const NOT_HERE =
  "This drive is only in this browser, and Masthead works on a Switchboard. Ask whoever runs yours for the address of its Masthead drive, and add it in Connect with “Create New Drive”, under “Add Drive”.";

const shelf = indexedShelf();
/** Connect can need a moment to know who was signed in here. */
const SURE = 3000;

/** Whether this Connect can sign people in without leaving the page. */
let hasMethods = false;
/** As Connect's own button: in the page where it can, else at Renown. */
const signIn = () =>
  hasMethods ? showPHModal({ type: "login" }) : openRenown();

const LOADING: Newsroom = showing({ status: "loading" });
const SIGNED_OUT: Newsroom = showing({ status: "signed-out", signIn });
const LOCAL_ONLY: Newsroom = showing({
  ...{ status: "failed", message: NOT_HERE },
  retry: () => window.location.reload(),
});

/** One that never changes. */
function showing(snapshot: Snapshot): Newsroom {
  return { snapshot: () => snapshot, subscribe: () => () => undefined };
}

/**
 * Connect leaves a drive's Switchboard out of its list if it didn't answer, or
 * let nobody in, when the page was loaded: without a network, or before somebody
 * signed in. What it has stored still names it.
 */
async function rememberedFor(driveId: string) {
  const sync = getPHStore()?.reactorClientModule?.reactorModule?.syncModule;
  if (!sync || !("remoteStorage" in sync)) return undefined;
  const known = await sync.remoteStorage.list();
  const its = known.find((one) => one.collectionId.driveId === driveId);
  const { url } = its?.channelConfig.parameters ?? {};
  return typeof url === "string"
    ? { base: getSwitchboardBaseFromChannelUrl(url) }
    : undefined;
}

/** Undefined as long as Connect can't tell, and null if there is none. */
function useSwitchboardOf(driveId: string | undefined) {
  const switchboards = useSwitchboards();
  const [found, setFound] = useState<{ of: string; base: string | null }>();
  useEffect(() => {
    if (driveId === undefined || !switchboards) return;
    return findSwitchboard(
      async () =>
        (await switchboards.locate(driveId)) ?? (await rememberedFor(driveId)),
      (base) => setFound({ of: driveId, base }),
    );
  }, [driveId, switchboards]);
  return found?.of === driveId ? found?.base : undefined;
}

export function useConnectNewsroom(): Newsroom {
  const address = useUser()?.address.toLowerCase();
  const status = useLoginStatus();
  const isSettling =
    status === undefined || status === "loading" || status === "checking";
  const methods = useRenownLoginMethods();
  useEffect(() => {
    hasMethods = methods.length > 0;
  }, [methods]);
  const [drive] = useSelectedDriveSafe();
  const driveId = drive?.header.id;
  const slug = drive?.header.slug;
  const base = useSwitchboardOf(driveId);
  useEffect(() => {
    if (driveId !== undefined && slug !== undefined) {
      bringBackLink({ id: driveId, slug });
    }
  }, [driveId, slug]);

  const live = useMemo(
    () =>
      address !== undefined && driveId !== undefined && base
        ? createLiveNewsroom({
            ...{ base, driveId, modules },
            keeping: createKeeping({ shelf, address, driveId, base }),
            desk: deskAt(address, () => getPHStore()?.renown ?? undefined),
            attention: pageAttention,
            ...{ put: putFile, measure: measureFile },
            signIn,
          })
        : null,
    [address, driveId, base],
  );
  // Copies of whoever was here before go, also if they signed out elsewhere.
  useEffect(() => {
    if (isSettling && address === undefined) return;
    const timer = setTimeout(
      () => void tidyCopies(shelf, address ?? null, Date.now()),
      SURE,
    );
    return () => clearTimeout(timer);
  }, [address, isSettling]);
  // The person has gone, or has opened something else.
  useEffect(() => () => live?.close(), [live]);

  return useMemo(() => {
    if (live) return live;
    if (address === undefined && !isSettling) {
      return SIGNED_OUT;
    }
    return address !== undefined && base === null ? LOCAL_ONLY : LOADING;
  }, [live, address, isSettling, base]);
}

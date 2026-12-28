/**
 * Who is signed in in this browser, for as long as Connect is open. The package
 * loads it at its start, before anybody opens a publication, since a copy of the
 * last person can still be on the device.
 */
import { getPHStore, subscribeToPHValue } from "@powerhousedao/reactor-browser";
import { indexedShelf } from "./live/shelf.js";
import { createHere, followSignIns } from "./live/who-is-here.js";

export const here = createHere(indexedShelf());

followSignIns(here, {
  find: () => getPHStore()?.renown ?? undefined,
  whenSet: (look) => subscribeToPHValue("renown", look),
  onStorage(look) {
    window.addEventListener("storage", look);
    return () => window.removeEventListener("storage", look);
  },
});

/** Which groups of the sidebar are folded. Each device remembers it. */
import { useMemo, useSyncExternalStore } from "react";
import { onDevice } from "./device.js";
import { foldedAfter, foldedIn, type Group } from "./sidebar.js";

const KEY = "masthead:folded";
const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Where the device can't keep it, it lasts as long as the page. */
let here: string | null = null;
const kept = () => here ?? onDevice.getItem(KEY) ?? "";

export function toggleGroup(group: Group) {
  const next = foldedAfter(foldedIn(kept()), group);
  here = null;
  try {
    onDevice.setItem(KEY, next);
  } catch {
    here = next;
  }
  for (const listener of [...listeners]) listener();
}

export function useFolded(): ReadonlySet<Group> {
  const now = useSyncExternalStore(subscribe, kept);
  return useMemo(() => foldedIn(now), [now]);
}

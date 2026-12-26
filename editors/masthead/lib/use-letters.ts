/** Whether single letters are shortcuts. Each person decides, on each device. */
import { useSyncExternalStore } from "react";

const KEY = "masthead:letters";
const OFF = "off";
const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

export const hasLetters = () => localStorage.getItem(KEY) !== OFF;

export function setLetters(isOn: boolean) {
  if (isOn) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, OFF);
  for (const listener of listeners) listener();
}

export const useLetters = (): boolean =>
  useSyncExternalStore(subscribe, hasLetters);

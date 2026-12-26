/** Whether single letters are shortcuts. Each person decides, on each device. */
import { useSyncExternalStore } from "react";
import { onDevice } from "./device.js";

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

/** Where the device can't keep it, it lasts as long as the page. */
let isOffHere = false;

export const hasLetters = () => !isOffHere && onDevice.getItem(KEY) !== OFF;

export function setLetters(isOn: boolean) {
  isOffHere = false;
  if (isOn) onDevice.removeItem(KEY);
  else {
    try {
      onDevice.setItem(KEY, OFF);
    } catch {
      isOffHere = true;
    }
  }
  for (const listener of listeners) listener();
}

export const useLetters = (): boolean =>
  useSyncExternalStore(subscribe, hasLetters);

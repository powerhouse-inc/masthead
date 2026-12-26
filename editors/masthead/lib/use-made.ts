/** A publication that was made and couldn't be opened, until it is. */
import { useCallback, useState } from "react";
import { forTheTab } from "./device.js";
import type { NewDrive } from "./newsroom.js";

export interface MadePublication {
  name: string;
  drive: NewDrive;
}

const KEY = "masthead:made";

function stored(): MadePublication | null {
  try {
    const made = JSON.parse(
      forTheTab.getItem(KEY) ?? "null",
    ) as Partial<MadePublication> | null;
    const { name, drive } = made ?? {};
    return name && drive ? { name, drive } : null;
  } catch {
    return null;
  }
}

/** Also there after a reload, so that nobody makes a second one. */
export function useMade(): [
  MadePublication | null,
  (made: MadePublication | null) => void,
] {
  const [made, setMade] = useState(stored);
  const keep = useCallback((next: MadePublication | null) => {
    setMade(next);
    if (!next) return forTheTab.removeItem(KEY);
    try {
      forTheTab.setItem(KEY, JSON.stringify(next));
    } catch {
      // Then it lasts as long as the page.
    }
  }, []);
  return [made, keep];
}

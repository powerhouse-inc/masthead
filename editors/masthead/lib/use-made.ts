/** A publication that was made and couldn't be opened, until it is. */
import { useCallback, useState } from "react";
import type { NewDrive } from "./newsroom.js";

export interface MadePublication {
  name: string;
  drive: NewDrive;
}

const KEY = "masthead:made";

function stored(): MadePublication | null {
  try {
    const made = JSON.parse(
      sessionStorage.getItem(KEY) ?? "null",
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
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
  }, []);
  return [made, keep];
}

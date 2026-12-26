/** What the app gets from where it runs: Connect, or the dev page. */
import { createContext, useContext } from "react";
import type { Command } from "../lib/commands.js";
import type { NewDrive } from "../lib/newsroom.js";

export interface Host {
  isDark: boolean;
  /** Changes the theme of everything, not only of the app. */
  setDark: (isDark: boolean) => void;
  /** Hears how many things need the person, for a badge outside the app. */
  tellNeeds?: (count: number) => void;
  /** Goes to a publication's new drive. */
  openDrive: (drive: NewDrive) => Promise<void>;
  /**
   * Signs the person out, where the app may do that. It is called only once
   * their words are saved, or they have said that it doesn't matter.
   */
  signOut?: () => Promise<void>;
  /** More for the palette and the person's menu. The dev page uses it. */
  extras?: readonly Command[];
}

export const HostContext = createContext<Host | null>(null);

export function useHost(): Host {
  const host = useContext(HostContext);
  if (!host) throw new Error("useHost needs a <HostContext>.");
  return host;
}

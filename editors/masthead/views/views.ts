/**
 * Every screen of the app. Each is a component that gets the `Place` it is
 * opened at and reads the rest with the hooks of `lib/use-newsroom.tsx`.
 */
import { createElement, lazy, useState, type ComponentType } from "react";
import type { Place, View } from "../lib/place.js";
import { Desk } from "./desk/Desk.js";
import { NewPost } from "./new/NewPost.js";

type Shown = ComponentType<{ place: Place }>;

export interface Screen {
  /** Read out when it opens. */
  name: string;
  Component: Shown;
  /** Loads it before anybody goes there. */
  load?: () => Promise<unknown>;
  /** The id names a part of it, or something over it: it isn't another page. */
  staysPut?: boolean;
}

/**
 * Loaded once somebody goes there, or once the app has nothing else to do. After
 * that it is there at once, without the word that it loads.
 */
function later(find: () => Promise<Shown>): Pick<Screen, "Component" | "load"> {
  let found: Shown | null = null;
  const load = async () => (found ??= await find());
  const Lazy = lazy(async () => ({ default: await load() }));
  return {
    load,
    // One that is on the screen stays the same, or it would begin anew.
    Component: function Later({ place }) {
      const [Component] = useState<Shown>(() => found ?? Lazy);
      return createElement(Component, { place });
    },
  };
}

export const VIEWS: Record<View, Screen> = {
  desk: { name: "Desk", Component: Desk },
  calendar: {
    name: "Calendar",
    ...later(async () => (await import("./calendar/Calendar.js")).Calendar),
    staysPut: true,
  },
  board: {
    name: "Board",
    ...later(async () => (await import("./board/Board.js")).Board),
  },
  integrations: {
    name: "Integrations",
    ...later(
      async () => (await import("./integrations/Integrations.js")).Integrations,
    ),
    staysPut: true,
  },
  // Not later, since the next key after N already means something on it.
  new: { name: "New post", Component: NewPost },
  post: {
    name: "Post",
    ...later(async () => (await import("./composer/Composer.js")).Composer),
  },
  settings: {
    name: "Settings",
    ...later(async () => (await import("./settings/Settings.js")).Settings),
    staysPut: true,
  },
};

/** So long after the start, at the latest, the other screens are loaded. */
const PATIENCE = 3000;

/** Loads the other screens, one after the other, while nothing else goes on. */
export function loadScreens(): () => void {
  const end = new AbortController();
  const idle = () =>
    new Promise<void>((resolve) => {
      // Safari has none.
      if (!("requestIdleCallback" in window)) setTimeout(resolve, PATIENCE);
      else requestIdleCallback(() => resolve(), { timeout: PATIENCE });
    });
  void (async () => {
    for (const { load } of Object.values(VIEWS)) {
      if (!load) continue;
      await idle();
      if (end.signal.aborted) return;
      // Offline, it is loaded when somebody goes there.
      await load().catch(() => undefined);
    }
  })();
  return () => end.abort();
}

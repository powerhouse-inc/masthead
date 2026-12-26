/**
 * Every screen of the app. The next ones take the place of their stand-in here:
 * a component that gets the `Place` it is opened at and reads the rest with the
 * hooks of `lib/use-newsroom.tsx`.
 */
import { lazy, type ComponentType } from "react";
import type { Place, View } from "../lib/place.js";
import { Desk } from "./desk/Desk.js";

export interface Screen {
  /** Read out when it opens. */
  name: string;
  Component: ComponentType<{ place: Place }>;
}

/** Loaded once somebody goes there. */
const stand = (
  name: "Calendar" | "Board" | "Integrations" | "NewPost" | "Settings",
) => lazy(async () => ({ default: (await import("./stand-ins.js"))[name] }));

export const VIEWS: Record<View, Screen> = {
  desk: { name: "Desk", Component: Desk },
  calendar: { name: "Calendar", Component: stand("Calendar") },
  board: { name: "Board", Component: stand("Board") },
  integrations: { name: "Integrations", Component: stand("Integrations") },
  new: { name: "New post", Component: stand("NewPost") },
  post: {
    name: "Post",
    Component: lazy(async () => ({
      default: (await import("./composer/Composer.js")).Composer,
    })),
  },
  settings: { name: "Settings", Component: stand("Settings") },
};

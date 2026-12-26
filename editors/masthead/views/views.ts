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
  /** The id names a part of it, or something over it: it isn't another page. */
  staysPut?: boolean;
}

/** Loaded once somebody goes there. */
const stand = (name: "NewPost" | "Post") =>
  lazy(async () => ({ default: (await import("./stand-ins.js"))[name] }));

const Integrations = lazy(async () => ({
  default: (await import("./integrations/Integrations.js")).Integrations,
}));

const Settings = lazy(async () => ({
  default: (await import("./settings/Settings.js")).Settings,
}));

const Calendar = lazy(async () => ({
  default: (await import("./calendar/Calendar.js")).Calendar,
}));

const Board = lazy(async () => ({
  default: (await import("./board/Board.js")).Board,
}));

export const VIEWS: Record<View, Screen> = {
  desk: { name: "Desk", Component: Desk },
  calendar: { name: "Calendar", Component: Calendar, staysPut: true },
  board: { name: "Board", Component: Board },
  integrations: {
    name: "Integrations",
    Component: Integrations,
    staysPut: true,
  },
  new: { name: "New post", Component: stand("NewPost") },
  post: { name: "Post", Component: stand("Post") },
  settings: { name: "Settings", Component: Settings, staysPut: true },
};

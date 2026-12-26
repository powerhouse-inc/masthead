/**
 * Every screen of the app. The next ones take the place of their stand-in here:
 * a component that gets the `Place` it is opened at and reads the rest with the
 * hooks of `lib/use-newsroom.tsx`.
 */
import { lazy, type ComponentType } from "react";
import type { Place, View } from "../lib/place.js";
import { Desk } from "./desk/Desk.js";
import { NewPost } from "./new/NewPost.js";

export interface Screen {
  /** Read out when it opens. */
  name: string;
  Component: ComponentType<{ place: Place }>;
}

/**
 * Loaded once somebody goes there. New post isn't, since the next key after N
 * already means something on it.
 */
const stand = (name: "Integrations" | "Settings") =>
  lazy(async () => ({ default: (await import("./stand-ins.js"))[name] }));

const Calendar = lazy(async () => ({
  default: (await import("./calendar/Calendar.js")).Calendar,
}));

const Board = lazy(async () => ({
  default: (await import("./board/Board.js")).Board,
}));

const Composer = lazy(async () => ({
  default: (await import("./composer/Composer.js")).Composer,
}));

export const VIEWS: Record<View, Screen> = {
  desk: { name: "Desk", Component: Desk },
  calendar: { name: "Calendar", Component: Calendar },
  board: { name: "Board", Component: Board },
  integrations: { name: "Integrations", Component: stand("Integrations") },
  new: { name: "New post", Component: NewPost },
  post: { name: "Post", Component: Composer },
  settings: { name: "Settings", Component: stand("Settings") },
};

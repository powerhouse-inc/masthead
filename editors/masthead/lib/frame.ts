/**
 * The frame around the screens: the sidebar beside them, or a drawer on a phone.
 * Only the frame goes by the width of the whole app. The screens go by what the
 * frame leaves them, see `PhoneContext` and the container `mh`.
 */
import { PHONE } from "./use-width.js";

/**
 * `wide`: the sidebar with everything in it. `rail`: only its signs, and the rest
 * over the page. `phone`: a row on top, and the sidebar as a drawer.
 */
export type Form = "wide" | "rail" | "phone";

/** From here on there is room for the sidebar and a whole screen. */
export const WIDE = 1100;

/**
 * On a phone the sidebar always comes over the page, and Connect's bar with it,
 * so there it is never `wide`: the bar has no other way in.
 */
export const formAt = (width: number, isPhone = false): Form =>
  width <= PHONE ? "phone" : width < WIDE || isPhone ? "rail" : "wide";

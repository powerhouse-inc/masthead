/** Where the keyboard is when it is nowhere in particular. */

/**
 * The page, or the app around everything. A click beside whatever takes the
 * focus gives it to the app, so that Connect's frame around it doesn't get it:
 * the app's keys count only while the focus is in the app.
 */
const NOWHERE = "body, .mh-frame, .mh-app, .mh-scroll";

export const isNowhere = (): boolean =>
  document.activeElement?.matches(NOWHERE) ?? true;

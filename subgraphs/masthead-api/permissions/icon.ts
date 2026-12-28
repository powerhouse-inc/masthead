/**
 * What Connect shows for a publication's drive: a front page, drawn like the
 * tiles of the other apps (a rounded tile with a gradient, white lines, and one
 * accent in yellow).
 */
const SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' width='512' height='512' viewBox='0 0 512 512' id='masthead-app-icon'><title>Masthead</title><defs><linearGradient id='mh-tile' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#22b8c4'/><stop offset='1' stop-color='#0a5566'/></linearGradient></defs><rect width='512' height='512' rx='68' fill='url(#mh-tile)'/><g fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='22'><g stroke='#ffffff'><rect x='112' y='112' width='288' height='288' rx='28'/><path d='M164 240v-72l46 54 46-54v72'/><path d='M164 294h184M164 344h112'/></g><path d='M306 174h42M306 234h42' stroke='#ffd25c'/></g></svg>";

export const ICON = `data:image/svg+xml,${encodeURIComponent(SVG)}`;

/**
 * Whether somebody has their hand on a part of the page. What lies there must
 * not move then: a second press would land on another button.
 */

export interface Hands {
  /** A button of the mouse is down, or a finger is, wherever that is. */
  isPressing: boolean;
  /** A question or a menu is open. After it the hand is where it was. */
  isCovered: boolean;
  /** The focus is in it, and one sees it or writes there. */
  hasFocus: boolean;
  /** The last thing used was a finger, which rests nowhere once it is lifted. */
  isTouch: boolean;
  /** The mouse rests on it. */
  isPointedAt: boolean;
  isInSight: boolean;
  /** When a finger was on it last. */
  touchedAt: number | null;
}

/** So long a finger may come back to where it was. */
export const TOUCHED_FOR = 5000;

export function isFree(hands: Hands, now: number): boolean {
  const { isPressing, isCovered, hasFocus, isTouch, touchedAt } = hands;
  if (isPressing || isCovered || hasFocus) return false;
  if (!isTouch) return !hands.isPointedAt;
  const isLongAgo = touchedAt === null || now - touchedAt >= TOUCHED_FOR;
  return isLongAgo && !hands.isInSight;
}

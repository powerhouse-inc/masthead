/** Finds the Switchboard that a drive comes from. */

/** Right after a start, Connect may not know its drives' servers yet. */
const LOOK_AGAIN = 300;
const LONG_ENOUGH = 5000;
/** Somebody can still add the drive by its address. */
const LOOK_LATER = 3000;

/**
 * Tells its address, without a slash at the end, or null if the drive comes from
 * none, such as one that is only in this browser. Never guesses. Gives a
 * function that ends the search.
 */
export function findSwitchboard(
  locate: () => Promise<{ base: string } | undefined>,
  tell: (base: string | null) => void,
): () => void {
  let isOver = false;
  let waited = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function look() {
    const found = await locate().catch(() => undefined);
    if (isOver) return;
    if (found) return tell(found.base);
    const isLate = waited >= LONG_ENOUGH;
    if (isLate && waited < Infinity) {
      waited = Infinity;
      tell(null);
    }
    const pause = isLate ? LOOK_LATER : LOOK_AGAIN;
    waited += pause;
    timer = setTimeout(() => void look(), pause);
  }
  void look();
  return () => {
    isOver = true;
    clearTimeout(timer);
  };
}

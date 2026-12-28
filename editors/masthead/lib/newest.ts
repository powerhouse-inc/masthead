/**
 * For questions that are asked again before the last answer is there. Answers
 * can come in another order, and an older one never takes a newer one's place.
 */
export function newestOf<T>(
  ask: () => Promise<T>,
  tell: (answer: T) => void,
): { ask: () => void; stop: () => void } {
  let asked = 0;
  let told = 0;
  return {
    ask() {
      const mine = ++asked;
      void ask().then((answer) => {
        if (mine <= told) return;
        told = mine;
        tell(answer);
      });
    },
    stop: () => {
      told = Infinity;
    },
  };
}

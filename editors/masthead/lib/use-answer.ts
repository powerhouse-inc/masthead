/** Something that a screen asks for once it is open. */
import { useCallback, useEffect, useState } from "react";
import type { Answering } from "./newsroom.js";
import { wordsOf } from "./use-newsroom.js";

export type Asked<T> =
  | { status: "loading" }
  | { status: "failed"; message: string; retry: () => void }
  | { status: "ready"; value: T };

/** `ask` stays the same as long as the question does. Null asks nothing. */
export function useAnswer<T>(
  ask: (() => Answering<T>) | null,
): [asked: Asked<T>, put: (value: T) => void] {
  const [asked, setAsked] = useState<Asked<T>>({ status: "loading" });
  const [tries, setTries] = useState(0);
  const retry = useCallback(() => {
    setAsked({ status: "loading" });
    setTries((count) => count + 1);
  }, []);
  useEffect(() => {
    if (ask === null) return;
    let isGone = false;
    void ask().then((answer) => {
      if (isGone) return;
      setAsked(
        answer.ok
          ? { status: "ready", value: answer.value }
          : { status: "failed", message: wordsOf(answer.error), retry },
      );
    });
    return () => {
      isGone = true;
    };
  }, [ask, tries, retry]);
  const put = useCallback(
    (value: T) => setAsked({ status: "ready", value }),
    [],
  );
  return [asked, put];
}

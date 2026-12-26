/** The form of a module's piece, asked for once the panel is open. */
import { useCallback, useEffect, useState } from "react";
import type { ConnectForm } from "../../lib/newsroom.js";
import { useReady, wordsOf } from "../../lib/use-newsroom.js";

export type LoadedForm =
  | { status: "loading" }
  | { status: "failed"; message: string; retry: () => void }
  | { status: "ready"; form: ConnectForm };

/** Null for what has none: the blog, and what people publish by hand. */
export function useForm(moduleId: string | null): LoadedForm {
  const { actions } = useReady();
  const { connectForm } = actions;
  const [loaded, setLoaded] = useState<LoadedForm>({ status: "loading" });
  const [tries, setTries] = useState(0);
  const retry = useCallback(() => {
    setLoaded({ status: "loading" });
    setTries((count) => count + 1);
  }, []);
  useEffect(() => {
    if (moduleId === null) return;
    let isGone = false;
    void connectForm(moduleId).then((answer) => {
      if (isGone) return;
      setLoaded(
        answer.ok
          ? { status: "ready", form: answer.value }
          : { status: "failed", message: wordsOf(answer.error), retry },
      );
    });
    return () => {
      isGone = true;
    };
  }, [connectForm, moduleId, tries, retry]);
  return loaded;
}

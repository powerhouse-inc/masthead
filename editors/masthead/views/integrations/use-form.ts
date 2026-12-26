/** The form of a module's piece, asked for once the panel is open. */
import { useCallback } from "react";
import type { ConnectForm } from "../../lib/newsroom.js";
import { useAnswer, type Asked } from "../../lib/use-answer.js";
import { useReady } from "../../lib/use-newsroom.js";

export function useForm(moduleId: string): Asked<ConnectForm> {
  const { actions } = useReady();
  const ask = useCallback(
    () => actions.connectForm(moduleId),
    [actions, moduleId],
  );
  return useAnswer(ask)[0];
}

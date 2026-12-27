/** Undo in the settings, with a question where it would touch an approval. */
import { useCallback } from "react";
import { settingBack, type SettingBack } from "../lib/setting-back.js";
import { useLatest } from "../lib/use-newsroom.js";
import { useSure } from "../ui/index.js";
import { Affected, postCount } from "./Affected.js";

export function useSettingBack() {
  const latest = useLatest();
  const sure = useSure();
  return useCallback(
    (options: SettingBack) =>
      settingBack({
        ...options,
        latest,
        isWanted: (lines) =>
          sure({
            title: "Undo it?",
            says: [`It changes something for ${postCount(lines.length)}:`],
            more: <Affected lines={lines} />,
            yes: "Undo it",
          }),
      }),
    [latest, sure],
  );
}

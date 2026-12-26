/** Connect's theme, which the app's own button changes for all of Connect. */
import { initTheme, useTheme } from "@powerhousedao/reactor-browser";
import { useCallback, useEffect, useState } from "react";

type Theme = ReturnType<typeof useTheme>["theme"];

/**
 * Listens for as long as it takes to change the theme once. In Connect 6.3.9
 * nobody else may: the loading screen and the page register the same listener,
 * which counts once, and the loading screen takes it along when it goes. It is
 * here only if nobody has listened, since it takes Connect's own along, too.
 */
function Listener({ theme }: { theme: Theme }) {
  const { setTheme } = useTheme();
  initTheme();
  useEffect(() => setTheme(theme), [setTheme, theme]);
  return null;
}

export function useDark() {
  const { theme, setTheme } = useTheme();
  const [wanted, setWanted] = useState<Theme | null>(null);
  // Heard. From then on, the theme can change elsewhere as well.
  if (wanted === theme) setWanted(null);
  const setDark = useCallback(
    (isDark: boolean) => {
      const next = isDark ? "dark" : "light";
      setTheme(next);
      setWanted(next);
    },
    [setTheme],
  );
  return {
    isDark: theme === "dark",
    setDark,
    listener: wanted !== null && wanted !== theme && (
      <Listener theme={wanted} />
    ),
  };
}

import { useCallback, useEffect, useRef } from "react";

/** Whether the part is still on the screen, for what goes on after a wait. */
export function useMounted(): () => boolean {
  const isMounted = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  return useCallback(() => isMounted.current, []);
}

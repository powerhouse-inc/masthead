/** How much room there is, for what CSS alone can't lay out. */
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

/** As the container query of `mh-phone` in ui/tokens.css. */
export const PHONE = 760;

/** Whether the app is as narrow as a phone, wherever it runs. */
export const PhoneContext = createContext(false);
export const useIsPhone = (): boolean => useContext(PhoneContext);

/** 0 until it is on the screen. Changes whenever it does. */
export function useWidth<T extends HTMLElement>(): [
  RefObject<T | null>,
  number,
] {
  const element = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measured = element.current;
    if (!measured) return;
    const measure = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(measured);
      const padding = parseFloat(paddingLeft) + parseFloat(paddingRight);
      setWidth(measured.clientWidth - padding);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(measured);
    return () => observer.disconnect();
  }, []);
  return [element, width];
}

/**
 * Whether things have to jump to their places: at first and after the width has
 * changed. Otherwise they glide there.
 */
export function useIsStill(width: number): boolean {
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setSettled(width));
    return () => cancelAnimationFrame(frame);
  }, [width]);
  return settled !== width;
}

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

/** Above it, a post has three columns: see `.mh-cols` in ui/composer.css. */
export const THREE_COLUMNS = 1280;
export const ColumnsContext = createContext(false);
export const useHasThreeColumns = (): boolean => useContext(ColumnsContext);

/**
 * Layouts in code count in sixteenths of a `rem`: a pixel, unless the reader has
 * set a larger text in their browser. Then everything on the line grows with it.
 */
const unit = () =>
  parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;

/** For styles, from what `useWidth` measures in. */
export const rem = (units: number) => `${units / 16}rem`;
export const glideTo = (units: number) => ({
  transform: `translateX(${rem(units)})`,
});

/** 0 until it is on the screen. Changes whenever it does. */
export function useWidth<T extends HTMLElement>(
  /** `px` compares with the container queries of the stylesheets. */
  measure: "units" | "px" = "units",
): [RefObject<T | null>, number] {
  const element = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measured = element.current;
    if (!measured) return;
    const read = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(measured);
      const padding = parseFloat(paddingLeft) + parseFloat(paddingRight);
      const inner = measured.clientWidth - padding;
      setWidth(measure === "px" ? inner : inner / unit());
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(measured);
    return () => observer.disconnect();
  }, [measure]);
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

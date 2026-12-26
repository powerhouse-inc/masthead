/**
 * The HTML of a post's text. It comes from `renderMarkdown`, which escapes all
 * that somebody typed. Images from other servers wait for a press: whoever put
 * one in would else learn when somebody reads the post, and from where.
 */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { htmlAsRead, leadsNowhere, type MainLink } from "../link.js";
import { useCopies } from "./copies.js";
import { withLoadButtons } from "./images.js";

/** Those that somebody has asked for since the app was opened. */
const wanted = new Set<string>();

export function Html({
  html,
  className,
  link = null,
}: {
  html: string;
  className: string;
  link?: MainLink | null;
}) {
  const copies = useCopies();
  const [count, setCount] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  /** The image that has just been asked for, which the keyboard goes on from. */
  const last = useRef<string | null>(null);
  const shown = useMemo(
    () => withLoadButtons(htmlAsRead(html, link), wanted, copies),
    // `wanted` stays the same set, and `count` goes up with it.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [html, link, count, copies.images, copies.addresses],
  );
  useLayoutEffect(() => {
    if (last.current === null) return;
    const images = frame.current?.querySelectorAll("img") ?? [];
    const image = [...images].find(
      (one) => one.getAttribute("src") === last.current,
    );
    last.current = null;
    image?.focus();
  }, [shown]);

  function onClick(event: MouseEvent) {
    const target = event.target as Element;
    const button = target.closest<HTMLElement>("button[data-src]");
    if (button) {
      wanted.add(button.dataset.src!);
      last.current = button.dataset.src!;
      return setCount((before) => before + 1);
    }
    const anchor = target.closest("a");
    if (!anchor) return;
    // The writer's own tab stays with the text.
    event.preventDefault();
    if (leadsNowhere(anchor.href)) return;
    window.open(anchor.href, "_blank", "noopener,noreferrer");
  }
  return (
    <div
      ref={frame}
      className={className}
      data-sent="text"
      onClick={onClick}
      dangerouslySetInnerHTML={{ __html: shown }}
    />
  );
}

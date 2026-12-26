/** Where the cursor of a field is on the screen, from the text below it. */
export function caretOf(area: HTMLTextAreaElement): DOMRect | null {
  const lines = area.value.slice(0, area.selectionEnd).split("\n");
  const line = area.previousElementSibling?.children.item(lines.length - 1);
  if (!line) return null;
  let left = lines.at(-1)?.length ?? 0;
  const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    if (left <= text.length) {
      const range = document.createRange();
      range.setStart(text, left);
      const rect = range.getClientRects().item(0);
      if (rect) return rect;
      break;
    }
    left -= text.length;
  }
  return line.getBoundingClientRect();
}

/** Scrolls as far as it takes to see the line that somebody types in. */
export function keepCaretInView(scroller: Element) {
  const area = document.activeElement;
  if (!(area instanceof HTMLTextAreaElement) || !scroller.contains(area)) {
    return;
  }
  const caret = caretOf(area);
  if (!caret) return;
  const { top, bottom } = scroller.getBoundingClientRect();
  const cover = scroller.querySelector(".mh-top")?.getBoundingClientRect();
  const start = Math.max(top, cover?.bottom ?? top) + 8;
  const end = bottom - 8;
  if (caret.bottom > end) scroller.scrollTop += caret.bottom - end;
  else if (caret.top < start) scroller.scrollTop -= start - caret.top;
}

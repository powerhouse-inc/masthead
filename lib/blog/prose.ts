/** The text of an article as the built-in pages show it, and their preview. */

/**
 * The article's HTML, fit for a page: headings start below the title and skip no
 * level, and wide tables and code can be scrolled by keyboard. Only tags that
 * `renderMarkdown` wrote are touched: it escapes every `<` of the text.
 */
export function prose(html: string, tableName: string): string {
  const open: number[] = [];
  return html
    .replace(/<(\/?)h([1-6])>/g, (_match, end: string, level: string) => {
      if (end) return `</h${Math.min(open.length + 1, 6)}>`;
      while (open.length > 0 && open[open.length - 1] >= Number(level)) {
        open.pop();
      }
      open.push(Number(level));
      return `<h${Math.min(open.length + 1, 6)}>`;
    })
    .replaceAll(
      "<table>",
      `<div class="scroll" role="region" aria-label="${tableName}" tabindex="0"><table>`,
    )
    .replaceAll("</table>", "</table></div>")
    .replaceAll("<pre>", '<pre tabindex="0">');
}

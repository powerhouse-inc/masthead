/** The text that WordPress gets, for the piece and for its preview. */
import type { PublishInput } from "../../integrations/types.js";
import { escapeHtml } from "../html.js";

/**
 * The text, and below it where it was published first, unless the connection
 * goes without that line.
 */
export function textWithOrigin(
  {
    role,
    html,
    canonicalUrl,
  }: Pick<PublishInput, "role" | "html" | "canonicalUrl">,
  hasLine: boolean,
): string {
  // A main post is the original itself.
  if (!hasLine || role === "MAIN" || !canonicalUrl) return html;
  const address = escapeHtml(canonicalUrl);
  return `${html}\n<p>First published at <a href="${address}">${address}</a></p>`;
}

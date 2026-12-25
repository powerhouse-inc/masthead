/** `lib/as-text`, with the error that a piece throws. */
import { asText as write, Unwritable } from "../../lib/as-text.js";
import { PostRefused } from "./errors.js";

export function asText(...args: Parameters<typeof write>): string {
  try {
    return write(...args);
  } catch (error) {
    if (error instanceof Unwritable) throw new PostRefused(error.message);
    throw error;
  }
}

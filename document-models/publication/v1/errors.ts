/**
 * The errors the Publication operations declare. An error's code derives
 * from its name: DuplicateItem has the code DUPLICATE_ITEM. Codegen writes this
 * file once and never regenerates it.
 */
import { ph } from "document-model";

export const DuplicateItem = ph.error("DuplicateItem", {
  description: "An item with the given id is already in the list.",
});

export const MissingItem = ph.error("MissingItem", {
  description: "No item has the given id.",
});

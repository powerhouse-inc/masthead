import { describe, expect, it } from "vitest";
import { PublicationV1 } from "../../index.js";

const { actions, reducer, utils } = PublicationV1;

describe("Publication v1 items", () => {
  it("adds an item and marks it done", () => {
    let document = reducer(
      utils.createDocument(),
      actions.addItem({ id: "item-1", label: "Write it down" }),
    );
    document = reducer(
      document,
      actions.setItemDone({ id: "item-1", done: true }),
    );
    expect(document.state.global.items).toStrictEqual([
      { id: "item-1", label: "Write it down", done: true },
    ]);
  });

  it("records the declared error for a duplicate id", () => {
    const add = actions.addItem({ id: "item-1", label: "Once" });
    const document = reducer(reducer(utils.createDocument(), add), add);
    expect(document.operations.global.at(-1)?.error).toBe(
      "Item item-1 is already in the list.",
    );
  });

  it("records the declared error for a missing item", () => {
    const document = reducer(
      utils.createDocument(),
      actions.setItemDone({ id: "item-2", done: true }),
    );
    expect(document.operations.global.at(-1)?.error).toBe(
      "No item has id item-2.",
    );
  });

  it("refuses an input the declaration does not allow", () => {
    expect(() =>
      actions.addItem({ id: "item-1", label: 1 as unknown as string }),
    ).toThrow();
  });
});

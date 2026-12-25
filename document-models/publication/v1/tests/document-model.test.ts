import { describe, expect, it } from "vitest";
import { PublicationV1 } from "../../index.js";

describe("Publication v1", () => {
  it("creates a document with the declared initial state", () => {
    const document = PublicationV1.utils.createDocument();
    expect(document.header.documentType).toBe("masthead/publication");
    expect(document.state.global).toStrictEqual({ items: [] });
  });
});

import { describe, expect, it } from "vitest";
import { PostV1 } from "../../index.js";

describe("Post v1", () => {
  it("creates a document with the declared initial state", () => {
    const document = PostV1.utils.createDocument();
    expect(document.header.documentType).toBe("masthead/post");
    expect(document.state.global).toStrictEqual({ items: [] });
  });
});

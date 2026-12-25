import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PostV1 } from "../../../document-models/post/index.js";
import Editor from "../editor.js";

const toolbar = vi.hoisted(() => vi.fn((_props: object) => null));
vi.mock("@powerhousedao/design-system/connect", () => ({
  DocumentToolbar: toolbar,
}));

const { actions, reducer, utils } = PostV1;
const render = (document: ReturnType<typeof utils.createDocument>) =>
  renderToStaticMarkup(<Editor document={document} dispatch={vi.fn()} />);

describe("Post editor", () => {
  beforeEach(() => toolbar.mockClear());

  it("offers no toolbar control that can write", () => {
    render(utils.createDocument());
    expect(toolbar.mock.calls[0]?.[0]).toMatchObject({
      enabledControls: ["download", "history", "close"],
    });
  });

  it("shows the title and the status", () => {
    const setUp = actions.setUp({
      publicationId: "publication-1",
      driveId: "drive-1",
      title: "Hello",
      status: "DRAFT",
      by: { id: "ada", name: "Ada" },
      at: "2026-12-25T09:00:00.000Z",
    });
    const html = render(reducer(utils.createDocument(), setUp));
    expect(html).toContain("Hello");
    expect(html).toContain("Draft");
    expect(html).toContain("Open its drive to work in Masthead");
  });

  it("falls back to the document's name without a title", () => {
    const document = utils.createDocument();
    document.header.name = "Untitled post";
    expect(render(document)).toContain("Untitled post");
  });
});

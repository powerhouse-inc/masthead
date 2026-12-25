import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PublicationV1 } from "../../../document-models/publication/index.js";
import Editor from "../editor.js";

const toolbar = vi.hoisted(() => vi.fn((_props: object) => null));
vi.mock("@powerhousedao/design-system/connect", () => ({
  DocumentToolbar: toolbar,
}));

describe("Publication editor", () => {
  it("offers no toolbar control that can write", () => {
    const document = PublicationV1.utils.createDocument();
    renderToStaticMarkup(<Editor document={document} dispatch={vi.fn()} />);
    expect(toolbar.mock.calls[0]?.[0]).toMatchObject({
      enabledControls: ["download", "history", "close"],
    });
  });
});

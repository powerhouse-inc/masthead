import { DocumentToolbar } from "@powerhousedao/design-system/connect";
import type { ActionOf, DocumentOf, EditorProps } from "document-model";
import type { Publication as documentModel } from "../../document-models/publication/index.js";

/** Read only: a publication is changed in Masthead, which checks who may. */
export default function Editor({
  document,
}: EditorProps<
  DocumentOf<typeof documentModel>,
  ActionOf<typeof documentModel>
>) {
  return (
    <div className="mx-auto max-w-4xl bg-background p-6">
      {/* No undo, redo, rename or update, and no Switchboard: its explorer
          opens signed in and can send mutations. */}
      <DocumentToolbar
        document={document}
        enabledControls={["download", "history", "close"]}
      />
      <div className="mt-6 rounded-lg border p-6">
        <h1 className="text-xl font-semibold">
          {document.state.global.name ?? document.header.name}
        </h1>
        <p className="mt-2">Open its drive to work in Masthead</p>
      </div>
    </div>
  );
}

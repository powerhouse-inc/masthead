import { DocumentToolbar } from "@powerhousedao/design-system/connect";
import type { ActionOf, DocumentOf, EditorProps } from "document-model";
import type { Post as documentModel } from "../../document-models/post/index.js";

type Status = DocumentOf<typeof documentModel>["state"]["global"]["status"];

const STATUS_LABELS: Record<Status, string> = {
  IDEA: "Idea",
  DRAFT: "Draft",
  IN_REVIEW: "In review",
  CHANGES_REQUESTED: "Changes requested",
  APPROVED: "Approved",
  PUBLISHING: "Publishing",
  PUBLISHED: "Published",
  ARCHIVED: "Archived",
};

/** Read only: a post is changed in Masthead, which checks who may. */
export default function Editor({
  document,
}: EditorProps<
  DocumentOf<typeof documentModel>,
  ActionOf<typeof documentModel>
>) {
  const { status, title } = document.state.global;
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
          {title.trim() || document.header.name}
        </h1>
        <p className="mt-2">{STATUS_LABELS[status]}</p>
        <p className="mt-2">Open its drive to work in Masthead</p>
      </div>
    </div>
  );
}

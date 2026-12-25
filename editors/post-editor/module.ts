/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type * as documentModelTypes from "document-model";
import { lazy } from "react";
import type { Post as documentModel } from "../../document-models/post/index.js";

/** Document editor module for the "masthead/post" document type */
export const PostEditor: documentModelTypes.EditorModule<
  documentModelTypes.DocumentOf<typeof documentModel>,
  documentModelTypes.ActionOf<typeof documentModel>
> = {
  Component: lazy(() => import("./editor.js")),
  documentTypes: ["masthead/post"],
  config: {
    id: "post-editor",
    name: "Post Editor",
  },
};

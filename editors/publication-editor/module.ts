/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type * as documentModelTypes from "document-model";
import { lazy } from "react";
import type { Publication as documentModel } from "../../document-models/publication/index.js";

/** Document editor module for the "masthead/publication" document type */
export const PublicationEditor: documentModelTypes.EditorModule<
  documentModelTypes.DocumentOf<typeof documentModel>,
  documentModelTypes.ActionOf<typeof documentModel>
> = {
  Component: lazy(() => import("./editor.js")),
  documentTypes: ["masthead/publication"],
  config: {
    id: "publication-editor",
    name: "Publication Editor",
  },
};

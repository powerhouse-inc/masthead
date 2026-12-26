import type { PHAppConfig } from "@powerhousedao/reactor-browser";

export const editorConfig: PHAppConfig = {
  // Files dropped on the app would become documents past Masthead's rules.
  isDragAndDropEnabled: false,
  allowedDocumentTypes: ["masthead/publication", "masthead/post"],
};

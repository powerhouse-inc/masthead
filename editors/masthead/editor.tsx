/**
 * Masthead in Connect. Each publication is a drive, and this is its app.
 *
 * It doesn't draw `children`, the editor of a document that is open in the
 * drive, and doesn't use `dispatch`: posts and publications change only through
 * the newsroom, which checks who may. Connect binds its undo keys in that
 * editor, so they don't exist here.
 */
import {
  logout,
  useSetPHAppConfig,
  useTheme,
} from "@powerhousedao/reactor-browser";
import type { EditorProps } from "document-model";
import { useMemo } from "react";
import { App } from "./App.js";
import { editorConfig } from "./config.js";
import { useConnectNewsroom } from "./lib/connect-newsroom.js";
import { openDrive } from "./lib/open-drive.js";
import type { Host } from "./shell/host.js";

export default function Editor(_props: EditorProps) {
  useSetPHAppConfig(editorConfig);
  const newsroom = useConnectNewsroom();
  const { theme, setTheme } = useTheme();
  const host = useMemo<Host>(
    () => ({
      isDark: theme === "dark",
      setDark: (isDark) => setTheme(isDark ? "dark" : "light"),
      openDrive,
      signOut: logout,
    }),
    [theme, setTheme],
  );
  return <App newsroom={newsroom} host={host} />;
}

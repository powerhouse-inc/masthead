/** The dev page: the app with the sample, without Connect. `pnpm app` */
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const project = fileURLToPath(new URL("../../..", import.meta.url));

export default defineConfig({
  root: project,
  cacheDir: "node_modules/.vite-masthead",
  plugins: [react(), tailwindcss()],
  optimizeDeps: { entries: ["editors/masthead/dev/index.html"] },
  server: { port: 5180 },
});

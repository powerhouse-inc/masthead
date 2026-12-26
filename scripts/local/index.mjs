/** Lets plain Node run `start.ts`, by the project's own way to find a module. */
import { runnerImport } from "vite";

await runnerImport(new URL("./start.ts", import.meta.url).pathname, {
  configFile: false,
  logLevel: "error",
});

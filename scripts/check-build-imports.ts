/**
 * Fails if the built package imports something that `package.json` doesn't
 * offer whoever installs it. Here every development dependency is there, so
 * nothing else would notice. Runs at the end of `pnpm build`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join } from "node:path";
import { parseAst } from "rolldown/parseAst";

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

/** What each package is imported by, for those that the manifest lacks. */
export function missingImports(
  dist: string,
  { name, dependencies, peerDependencies }: Manifest,
): Map<string, string> {
  const offered = new Set([
    name,
    ...Object.keys(dependencies ?? {}),
    ...Object.keys(peerDependencies ?? {}),
  ]);
  const missing = new Map<string, string>();
  for (const file of readdirSync(dist, { recursive: true, encoding: "utf8" })) {
    if (!/\.m?js$/.test(file)) continue;
    for (const source of sourcesIn(readFileSync(join(dist, file), "utf8"))) {
      if (/^[./]/.test(source) || isBuiltin(source)) continue;
      const [scope, rest] = source.split("/");
      const from = source.startsWith("@") ? `${scope}/${rest}` : scope;
      if (!offered.has(from)) missing.set(from, file);
    }
  }
  return missing;
}

/** Everything that the code imports or passes on from elsewhere. */
function sourcesIn(code: string): string[] {
  const found: string[] = [];
  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    const { type, source } = node as {
      type?: string;
      source?: { value?: unknown } | null;
    };
    const imports = type && /^(Import|Export)/.test(type) && source?.value;
    if (typeof imports === "string") found.push(imports);
    for (const child of Object.values(node)) visit(child);
  };
  visit(parseAst(code));
  return found;
}

if (import.meta.main) {
  const root = join(import.meta.dirname, "..");
  const manifest = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  ) as Manifest;
  const missing = missingImports(join(root, "dist"), manifest);
  for (const [name, file] of missing) {
    console.error(
      `dist/${file} imports ${name}, which package.json lists neither as a dependency nor as a peer dependency.`,
    );
  }
  if (missing.size > 0) process.exitCode = 1;
}

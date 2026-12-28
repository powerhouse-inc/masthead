/**
 * Fails if the package that npm would pack holds what nobody should get:
 * source maps, tests and their helpers, the development pages, a path of
 * somebody's computer or a key. Runs at the end of `pnpm build`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PATHS: [RegExp, string][] = [
  [/\.map$/, "a source map"],
  [/(^|\/)tests\/|\.test\./, "a test"],
  [
    /(^|\/|-)testing([-.]|\/)|stand-ins?\b|(^|\/)stand-?ins?[-./]/i,
    "a helper of tests",
  ],
  [/(^|\/)editors\/masthead\/dev\//, "a development page"],
  [/(^|\/)\.(ph|env)/, "a setting of this computer"],
];

const TEXTS: [RegExp, string][] = [
  [
    /(?:\/home\/|\/Users\/|\\Users\\)[\w.-]+[/\\]/,
    "a path of somebody's computer",
  ],
  [/\bsk-(?:or-v1-|proj-|ant-)[\w-]{32,}/, "a key"],
  [/\b(?:ghp_[A-Za-z0-9]{36}|AKIA[0-9A-Z]{16}|xox[bap]-\d{8,}-)/, "a key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/]/, "a private key"],
];

const found = (rules: [RegExp, string][], text: string) =>
  rules.find(([rule]) => rule.test(text))?.[1];

export const pathProblem = (path: string) => found(PATHS, path);
export const textProblem = (text: string) => found(TEXTS, text);

if (import.meta.main) {
  const root = join(import.meta.dirname, "..");
  const [{ files }] = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }),
  ) as [{ files: { path: string }[] }];
  const problems = files.flatMap(({ path }) => {
    const problem =
      pathProblem(path) ?? textProblem(readFileSync(join(root, path), "utf8"));
    return problem ? [`${path}: ${problem}`] : [];
  });
  if (problems.length > 0) {
    console.error(
      `The package must not hold this (${problems.length}):\n${problems.slice(0, 20).join("\n")}`,
    );
    process.exit(1);
  }
  console.log(
    `The package's ${files.length} files hold nothing they shouldn't.`,
  );
}

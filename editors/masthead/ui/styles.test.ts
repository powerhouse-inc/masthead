import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const APP = fileURLToPath(new URL("..", import.meta.url));
const files = readdirSync(APP, { recursive: true, encoding: "utf8" }).filter(
  (file) => !file.startsWith("dev/"),
);
const read = (file: string) => readFileSync(join(APP, file), "utf8");
const styles = files.filter((file) => file.endsWith(".css"));

/**
 * In a deployed Connect, a package's styles rank below Connect's own utilities:
 * its plain `grid` beats our `mh-phone:block`, whatever the selector. Built into
 * Connect, as in Vetra and on the dev page, the app looks right without it.
 */
describe("Tailwind classes", () => {
  it("are important where they switch another one for a width", () => {
    const switches = /(?<![\w-])mh-(?:mid|narrow|phone):[^\s"'`]+/g;
    const weak = files
      .filter((file) => file.endsWith(".tsx"))
      .flatMap((file) =>
        [...read(file).matchAll(switches)].flatMap(([name]) =>
          name.endsWith("!") ? [] : [`${file}: ${name}`],
        ),
      );
    expect(weak).toEqual([]);
  });
});

describe("the app's own rules", () => {
  it("keep coloured bars off notes and warnings", () => {
    const bars = files.filter(
      (file) =>
        /\.(tsx|css)$/.test(file) &&
        /\bborder-l-[24]\b|border-left:\s*[24]px solid var\(--mh-(?:red|pencil)|inset 4px 0 0/.test(
          read(file),
        ),
    );
    expect(bars).toEqual([]);
  });

  it("touch nothing but the app", () => {
    const foreign = styles.flatMap((file) =>
      read(file)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        // Rules of the first level inside a layer, and their selectors.
        .filter((line) => /^ {2}[^ @}].*[{,]$/.test(line))
        .map((line) => line.trim())
        .filter((line) => !/\.mh\b|\.mh-|^::view-transition.*mh-/.test(line))
        .map((line) => `${file}: ${line}`),
    );
    // Steps of `@theme` and of keyframes aren't selectors.
    expect(foreign.filter((line) => !/: (--|from|to )/.test(line))).toEqual([]);
  });

  it("belong to one file each, so that no two parts share a name by chance", () => {
    const homes = new Map<string, Set<string>>();
    // The tokens are for all, and their file gives nothing its looks.
    const looks = styles.filter((file) => file !== "ui/tokens.css");
    for (const file of looks) {
      // A class alone at the start of a rule, which gives it its looks.
      const names = read(file).matchAll(/^ {2}(\.mh-[\w-]+)(?: \{|,)$/gm);
      for (const [, name] of names) {
        homes.set(name, (homes.get(name) ?? new Set()).add(file));
      }
    }
    const shared = [...homes].filter(([, files]) => files.size > 1);
    expect(shared.map(([name, files]) => [name, ...files])).toEqual([]);
  });

  it("of the frame are the frame's alone, also with an attribute", () => {
    // Everything stands in these, so other files say what changes in them.
    const forAll = new Set([".mh", ".mh-app", ".mh-float", ".mh-slab"]);
    const alone = /^ {2,4}(\.mh[\w-]*)(?:\[[^\]]*\]|:[\w-]+)*(?: \{|,)$/gm;
    const namesIn = (file: string) =>
      new Set([...read(file).matchAll(alone)].map(([, name]) => name));
    const frame = [...namesIn("ui/tokens.css")].filter(
      (name) => !forAll.has(name),
    );
    const clashes = styles
      .filter((file) => file !== "ui/tokens.css")
      .flatMap((file) =>
        frame
          .filter((name) => namesIn(file).has(name))
          .map((name) => `${name} in ${file}`),
      );
    expect(clashes).toEqual([]);
  });

  it("measure one box, which is there once", () => {
    const measured = styles.flatMap((file) =>
      [...read(file).matchAll(/(\.mh-[\w-]+) \{\s+container: mh \//g)].map(
        ([, name]) => name.slice(1),
      ),
    );
    expect(measured).toHaveLength(1);
    const uses = files.filter(
      (file) =>
        file.endsWith(".tsx") &&
        new RegExp(`(?<![\\w-])${measured[0]}(?![\\w-])`).test(read(file)),
    );
    expect(uses).toEqual(["App.tsx"]);
  });

  it("of one screen aren't named by another, where they mean something else", () => {
    // Its pills are everybody's.
    const shared = new Set(["ui/picker.css .mh-pick"]);
    const screens = ["new", "picker", "board", "calendar", "composer", "parts"]
      // The rest of the Composer are `previews.css` and `state.css`.
      .map((name) => `ui/${name}.css`);
    const clashes = screens.flatMap((home) => {
      const own = read(home).matchAll(/^ {2}(\.mh-[\w-]+)(?: \{|,)$/gm);
      return [...new Set([...own].map(([, name]) => name))].flatMap((name) =>
        screens
          .filter((file) => file !== home && !shared.has(`${home} ${name}`))
          .filter((file) => new RegExp(`\\${name}(?![\\w-])`).test(read(file)))
          .map((file) => `${name} of ${home} in ${file}`),
      );
    });
    expect(clashes).toEqual([]);
  });

  it("are in the layer for packages, so Connect's order holds", () => {
    for (const file of styles) {
      const code = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
      const outside = [...code.matchAll(/^([^\s}][^{;]*)[{;]/gm)]
        .map(([, start]) => start.trim())
        .filter(
          (start) =>
            !/^@(layer external-packages|theme|custom-variant)/.test(start),
        );
      expect(outside, file).toEqual([]);
    }
  });

  it("follow the app's width, never the window's", () => {
    const queries = styles.flatMap(
      (file) => read(file).match(/@media[^{]*width[^{]*/g) ?? [],
    );
    expect(queries).toEqual([]);
  });
});

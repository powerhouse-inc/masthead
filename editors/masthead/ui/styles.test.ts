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

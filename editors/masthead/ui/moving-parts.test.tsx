import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { createMover, type How, type MoveRules } from "../lib/moving.js";
import { DropZone, useTarget } from "./index.js";
import { MoveChoices } from "./MoveChoices.js";
import { MovingContext } from "./moving-context.js";

/** Two columns, of which the second takes nothing. */
const rules: MoveRules = {
  nameOf: (id) => id,
  whyNot: () => null,
  startOf: () => "drafts",
  nowhere: "",
  next: () => null,
  target: (_, key) => ({
    key,
    verb: "Move here",
    place: key,
    says: "It becomes a draft.",
    why: key === "out" ? "Posts go out by themselves, at their slot." : null,
  }),
  drop: () => Promise.resolve(true),
};

function shown(children: ReactNode, how?: How) {
  const mover = createMover(rules, { tell: vi.fn(), refuse: vi.fn() });
  if (how) mover.pickUp("a", how);
  return renderToStaticMarkup(
    <MovingContext value={{ mover, rules }}>{children}</MovingContext>,
  );
}

const Because = ({ column }: { column: string }) => (
  <p>{useTarget(column)?.why ?? "Fine."}</p>
);

describe("useTarget", () => {
  it("gives a column its reason while something is moved", () => {
    expect(shown(<Because column="out" />)).toBe("<p>Fine.</p>");
    expect(shown(<Because column="out" />, "choose")).toBe(
      "<p>Posts go out by themselves, at their slot.</p>",
    );
    expect(shown(<Because column="drafts" />, "drag")).toBe("<p>Fine.</p>");
  });
});

describe("a place", () => {
  it("says what a drop does there, and only where one is possible", () => {
    expect(shown(<DropZone target="drafts" />)).not.toContain("Move here");
    expect(shown(<DropZone target="drafts" />, "drag")).toContain("Move here");
    expect(shown(<DropZone target="drafts" />, "choose")).toContain(
      "It becomes a draft.",
    );
    const shut = shown(<DropZone target="out" />, "drag");
    expect(shut).toContain("data-shut");
    expect(shut).not.toContain("Move here");
  });
});

describe("the bar on a screen without room for its places", () => {
  const places = [{ key: "drafts" }, { key: "out" }];
  const list = (aim: string | null) => {
    const mover = createMover(rules, { tell: vi.fn(), refuse: vi.fn() });
    return renderToStaticMarkup(
      <MoveChoices id="a" {...{ aim, places, mover, rules }} />,
    );
  };

  it("lists all of them, with what a tap does or why it isn't possible", () => {
    const [drafts, out] = list("drafts").split("</li>");
    expect(drafts).toContain("Move here");
    expect(drafts).toContain("It becomes a draft.");
    expect(drafts).not.toContain("aria-disabled");
    expect(out).toContain("Posts go out by themselves, at their slot.");
    expect(out).toContain('aria-disabled="true"');
  });
});

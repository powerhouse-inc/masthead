import { z } from "zod";
import { gapsIn, quoteIn, readAnswer } from "./answers.js";

const Said = z.object({ text: z.string() });

describe("readAnswer", () => {
  it("reads JSON as it should be", () => {
    expect(readAnswer('{"text":"a"}', Said)).toEqual({ text: "a" });
  });

  it.each([
    ['```json\n{"text":"a"}\n```'],
    ['Here you are:\n\n{"text":"a"}\n\nAnything else?'],
    ['{"text":"a",}'],
    ['Put {link} there: {"text":"a"}'],
  ])("reads it leniently: %s", (answer) => {
    expect(readAnswer(answer, Said)).toEqual({ text: "a" });
  });

  it("takes line breaks inside a text", () => {
    expect(readAnswer('{"text":"a\n\n\t{b} \\"c\\""}', Said)).toEqual({
      text: 'a\n\n\t{b} "c"',
    });
  });

  it.each(["", "null", "[]", '{"text":7}', '{"text":"a', "{{{{", "sorry"])(
    "doesn't make sense of %j",
    (answer) => expect(readAnswer(answer, Said)).toBeNull(),
  );

  it("is done with 100 KB of nonsense at once", () => {
    const start = performance.now();
    for (const nonsense of ["{", '{"', "[{", 'x"\\{', "```json", "{} "]) {
      const answer = nonsense.repeat(100_000 / nonsense.length);
      expect(readAnswer(answer, Said)).toBeNull();
    }
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

describe("quoteIn", () => {
  const text = "The **mayor** said: “We’re\nnot going.”  Then she left.";

  it("gives the words as the text has them", () => {
    expect(quoteIn(text, "Then she left.")).toBe("Then she left.");
    expect(quoteIn(text, "The mayor said")).toBe("The **mayor** said");
    expect(quoteIn(text, `"We're not going."`)).toBe("“We’re\nnot going.”");
    expect(quoteIn(text, "...not going...")).toBe("not going");
  });

  it.each(["The mayor lied", "", "  ", "...", "**"])(
    "gives nothing for %j",
    (quote) => expect(quoteIn(text, quote)).toBeNull(),
  );
});

describe("gapsIn", () => {
  it("lists each gap once, in order", () => {
    expect(
      gapsIn(
        "About [number of visitors] came, says [name of the organiser].",
        "[number of visitors]",
      ),
    ).toEqual(["number of visitors", "name of the organiser"]);
  });

  it("leaves out links, images, footnotes and tasks", () => {
    expect(
      gapsIn(
        "[a site](https://x.org) ![a cat](cat.png) [^1] [the paper][1] - [ ] do, - [x] done \\[no\\]\n\n[paper]: https://x.org",
      ),
    ).toEqual([]);
  });
});

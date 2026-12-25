import { escaped } from "./markdown.js";

describe("text for Discord", () => {
  it.each([
    ["*a* **b** _c_ __d__", "\\*a\\* \\*\\*b\\*\\* \\_c\\_ \\_\\_d\\_\\_"],
    ["~~e~~ ||f|| `g` h\\i", "\\~\\~e\\~\\~ \\|\\|f\\|\\| \\`g\\` h\\\\i"],
    ["# A\n## B\n### C\n-# d", "\\# A\n\\## B\n\\### C\n\\-# d"],
    ["> q\n>>> r\n - s\n+ t", "\\> q\n\\>>> r\n \\- s\n\\+ t"],
    ["1. one\n2026. A year", "1\\. one\n2026\\. A year"],
    [
      "[a](b) <@1> <#2> <:x:3> <t:4>",
      "\\[a](b) \\<@1> \\<#2> \\<:x:3> \\<t:4>",
    ],
    // Nothing to do with signs in the middle of a line.
    ["#tag, a - b > c 3.5 a<b", "#tag, a - b > c 3.5 a<b"],
    // Links stay as they are.
    [
      "_see_ https://example.com/a_b_c?d=*e* now",
      "\\_see\\_ https://example.com/a_b_c?d=*e* now",
    ],
    ["{link}", "{link}"],
    // Angle brackets would be taken by Discord, so it gets a pair to take.
    ["<https://a.com/x_y>", "\\<<https://a.com/x_y>\\>"],
    ["see <{link}>.", "see \\<<{link}>\\>."],
    // What hangs on a link is set apart from it.
    ["https://a.com)*bold*", "<https://a.com>)\\*bold\\*"],
    ["https://a.com,_it_", "<https://a.com>,\\_it\\_"],
    ["https://a.com`code`", "<https://a.com>\\`code\\`"],
    ["**https://a.com**", "\\*\\*<https://a.com>\\*\\*"],
    ["||https://a.com||", "\\|\\|<https://a.com>\\|\\|"],
    // Brackets that the address opened are part of it.
    ["https://a.com/A_(b)", "https://a.com/A_(b)"],
  ])("escapes %j", (text, result) => {
    expect(escaped(text)).toBe(result);
  });
});

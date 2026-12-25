import { hide } from "./hide.js";

const TOKEN = "tok_4711-geheim-abcdef";
const TEXT = 'The first line of "the post".\nThe second line, a bit longer.';

const nothing = { secrets: [], content: [] };

describe("hide", () => {
  it("leaves other words alone", () => {
    expect(hide("Mastodon refused this.", nothing)).toBe(
      "Mastodon refused this.",
    );
    expect(hide("It is refused.", { secrets: [""], content: [""] })).toBe(
      "It is refused.",
    );
  });

  it("takes out a secret, also when it is cut short, quoted or encoded", () => {
    const secrets = [TOKEN, "a b/c+d&e=f"];
    for (const said of [
      `Invalid token ${TOKEN}.`,
      `Invalid token ${TOKEN.slice(0, 11)}…`,
      `Authorization: Bearer ${TOKEN}`,
      `?key=${encodeURIComponent("a b/c+d&e=f")}`,
    ]) {
      const left = hide(said, { secrets, content: [] });
      expect(left).not.toMatch(/tok_|4711|geheim|%2F|%26/);
    }
  });

  it("keeps the host of a secret address, and hides the rest", () => {
    const secrets = ["https://hooks.example.com/catch/12345/abcdef"];
    expect(
      hide("hooks.example.com has no POST /catch/12345/abcdef here", {
        secrets,
        content: [],
      }),
    ).toBe("hooks.example.com has no POST … here");
  });

  it("takes out the post's text, whole or in part, also as JSON", () => {
    for (const said of [
      `Bad text: ${TEXT}`,
      `Bad text: ${TEXT.slice(4, 24)}`,
      `Bad body: ${JSON.stringify({ status: TEXT })}`,
    ]) {
      const left = hide(said, { secrets: [], content: [TEXT] });
      expect(left).toContain("Bad ");
      expect(left).not.toMatch(/first line|second line|the post/);
    }
  });

  it("takes out a short title only as whole words", () => {
    const content = ["Rain"];
    expect(
      hide("Rain: is taken. Raining is not.", { secrets: [], content }),
    ).toBe("…: is taken. Raining is not.");
  });

  it("cuts a long message, but never the time to wait", () => {
    const long = hide("x ".repeat(2000), nothing);
    expect(long.length).toBeLessThanOrEqual(401);
    const limited = hide(`${"x ".repeat(2000)}retry after 30 s`, nothing);
    expect(limited).toMatch(/… retry after 30 s$/);
    expect(
      hide("Too many. retry after 30 s", {
        secrets: [],
        content: ["retry after 30 s"],
      }),
    ).toBe("Too many. retry after 30 s");
  });
});

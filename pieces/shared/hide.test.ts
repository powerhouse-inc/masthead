import { PostRefused, RateLimited, SignInExpired } from "./errors.js";
import {
  hasSecret,
  labelOf,
  nameOfHost,
  safeMessage,
  secretsOf,
} from "./hide.js";

const TOKEN = "tok_4711-geheim-abcdef";
const HOOK = "https://hooks.example.com/catch/12345/abcdef?key=qwertz";
const WITH_LOGIN = "https://anna:s3cr3tpass-99@example.com/hook/77";

const base64 = (text: string) => Buffer.from(text).toString("base64");

/** What a person reads when the platform says this. */
const told = (
  said: string,
  { secrets = [] as string[], content = [] as string[] } = {},
) => safeMessage(new PostRefused("No.", said), { secrets, content });

describe("the platform's own words", () => {
  it("are shown when they are harmless", () => {
    expect(told("Text is too long")).toBe("No. It said: Text is too long.");
    expect(told("")).toBe("No.");
    expect(safeMessage(new PostRefused("No."), nothing)).toBe("No.");
  });

  it("are shown without tags, escapes and line breaks", () => {
    expect(told("<b>Too</b>\n\u202elong &amp; wide!")).toBe(
      "No. It said: Too long & wide!",
    );
  });

  it("are cut when they are long", () => {
    const said = told("so ".repeat(5000));
    expect(said.length).toBeLessThan(450);
    expect(said).toMatch(/…$/);
  });

  it("take no time, whatever they are", () => {
    const start = performance.now();
    for (const text of ["<", "&", "\\", "%4", "a "]) {
      told(text.repeat(500_000), { content: [text.repeat(50_000)] });
    }
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

const nothing = { secrets: [], content: [] };

describe("a platform that quotes the post", () => {
  const SHORT_LINES = "We are\nsold To\nAcme Ltd\nFor 9 m\nEUR On\nFriday";

  it.each([
    ["as it is", SHORT_LINES],
    ["on one line", SHORT_LINES.replaceAll("\n", " ")],
    ["as JSON", JSON.stringify(SHORT_LINES)],
    ["as JSON in JSON", JSON.stringify(JSON.stringify(SHORT_LINES))],
    ["in an address", encodeURIComponent(SHORT_LINES)],
    ["as a form", new URLSearchParams({ a: SHORT_LINES }).toString()],
    ["as HTML", SHORT_LINES.replaceAll("\n", "<br>")],
    ["with escaped tags", SHORT_LINES.replaceAll("\n", "&lt;br&gt;")],
    ["with numbered characters", SHORT_LINES.replaceAll("\n", "&#10;")],
    ["in capitals", SHORT_LINES.toUpperCase()],
    ["in part", "sold To\nAcme"],
    ["with marks between", "We-are_sold/To*Acme"],
  ])("isn't quoted: %s", (_, quote) => {
    expect(told(`Bad text: ${quote}.`, { content: [SHORT_LINES] })).toBe("No.");
  });

  it.each([
    ["Größe ändert Übung", "Gr&ouml;&szlig;e &auml;ndert &Uuml;bung"],
    ["Größe ändert Übung", "Gr\\u00f6\\u00dfe \\u00e4ndert \\u00dcbung"],
    ["Größe ändert Übung", "Große andert Ubung"],
    ["我们把公司卖给了别人", "把公司卖"],
    ["ขายบริษัทแล้ว", "ขายบริ"],
    ["x < y z w > q", "y z w"],
    ["<p>We <b>are</b> sold</p>", "We are sold"],
  ])("knows %j in %j", (text, quote) => {
    expect(told(`Bad: ${quote}`, { content: [text] })).toBe("No.");
  });

  // One word of these says as much as several English ones.
  it.each([
    ["우리는 회사를 매각했습니다", "회사를 매각했습니다"],
    ["நிறுவனத்தை விற்றுவிட்டோம் இன்று", "நிறுவனத்தை விற்றுவிட்டோம்"],
    [
      "Unternehmensverkauf abgeschlossen am Freitag",
      "UNTERNEHMENSVERKAUF abgeschlossen",
    ],
  ])("needs only two words of %j", (text, quote) => {
    expect(told(`Bad: ${quote}`, { content: [text] })).toBe("No.");
  });

  it("still needs three characters of a script without spaces", () => {
    expect(told("内容不能为空", { content: ["我们不能说"] })).toBe(
      "No. It said: 内容不能为空.",
    );
  });

  it.each(["Sold!", "Sold today", "매각", "🎉🎉", "x".repeat(300_000)])(
    "says nothing of the platform's when the text is as short as %j",
    (text) => {
      for (const error of [
        new PostRefused("No.", "Too long"),
        new PostRefused("No.", `Bad: ${text.slice(0, 40)}`),
      ]) {
        const hidden = { secrets: [], content: [text], text };
        expect(safeMessage(error, hidden)).toBe("No.");
      }
    },
  );

  it("gives the reason when there is no text at all", () => {
    const hidden = { secrets: [], content: [""], text: " " };
    expect(safeMessage(new PostRefused("No.", "Add a text"), hidden)).toBe(
      "No. It said: Add a text.",
    );
  });

  it("survives a title that is one huge word", () => {
    const content = ["x".repeat(300_000)];
    expect(told("Title is too long", { content })).toBe(
      "No. It said: Title is too long.",
    );
  });

  it("still gives a reason that only shares a word or two", () => {
    const content = ["The text is about rain"];
    expect(told("Validation failed: Text is too long", { content })).toBe(
      "No. It said: Validation failed: Text is too long.",
    );
  });

  it("hides a title or a tag of one or two words", () => {
    const content = ["Rain", "Acme Ltd", "東京", "a"];
    expect(told("Rain, raining: a ACME, LTD 在東京了", { content })).toBe(
      "No. It said: …, raining: a … 在…了.",
    );
  });
});

describe("credentials", () => {
  it.each([
    ["whole", `Invalid ${TOKEN}`],
    ["cut short", `Invalid ${TOKEN.slice(0, 11)}...`],
    ["encoded", `Invalid ${encodeURIComponent("a b/c+d&e=f")}`],
    ["as Base64", `Invalid ${base64(TOKEN)}`],
    ["as a password in Base64", `Basic ${base64(`user:${TOKEN}`)}`],
    ["as a user in Base64", `Basic ${base64(`${TOKEN}:x`)}`],
  ])("are hidden: %s", (_, said) => {
    const left = told(said, { secrets: [TOKEN, "a b/c+d&e=f"] });
    expect(left).toMatch(/^No\. It said: (?:Invalid|Basic) .*…/);
    expect(left).not.toMatch(/tok_|4711|geheim|c\+d|%2F/);
    for (const part of base64(TOKEN).match(/.{8}/g) ?? []) {
      expect(left).not.toContain(part);
    }
  });

  it("are hidden in an address, but its host stays", () => {
    expect(
      told("hooks.example.com has no POST /catch/12345/abcdef?key=qwertz", {
        secrets: [HOOK],
      }),
    ).toBe("No. It said: hooks.example.com has no POST ….");
  });

  it("are hidden when they stand before the host", () => {
    const secrets = [WITH_LOGIN];
    expect(
      told("User anna with password s3cr3tpass-99 not allowed", { secrets }),
    ).toBe("No. It said: User … with password … not allowed.");
    const basic = base64("anna:s3cr3tpass-99");
    expect(told(`Basic ${basic}`, { secrets })).not.toContain(
      basic.slice(0, 10),
    );
  });

  it.each([
    ["a user name", "anna"],
    ["a user name with its colon", "anna:"],
    ["a password with ~ and ?", "pw~~~???>>>"],
  ])("are hidden as Base64 of either kind: %s", (_, part) => {
    const secrets = ["https://anna:pw~~~%3F%3F%3F>>>@example.com/hook/77"];
    for (const kind of ["base64", "base64url"] as const) {
      const code = Buffer.from(part).toString(kind);
      expect(told(`Not ${code} here`, { secrets })).toBe(
        "No. It said: Not … here.",
      );
      expect(told(`Not ${code.replace(/=+$/, "")} here`, { secrets })).toBe(
        "No. It said: Not … here.",
      );
    }
  });

  it("are hidden in a host name that somebody got for themselves", () => {
    const secrets = ["https://eo1abc23def45.m.example.net/"];
    const said = "Nothing at eo1abc23def45.m.example.net today";
    expect(told(said, { secrets })).toBe(
      "No. It said: Nothing at ….m.example.net today.",
    );
  });

  it("are hidden right after the host, however short the path is", () => {
    const secrets = ["https://s.example.com/x7Kq9"];
    expect(told("No https://s.example.com/x7Kq9 here", { secrets })).toBe(
      "No. It said: No https://s.example.com… here.",
    );
  });

  it("aren't found in harmless parts of an address", () => {
    const secrets = ["https://hooks.example.com/articles?lang=de&n=1"];
    expect(told("Text in de has 1 mistake", { secrets })).toBe(
      "No. It said: Text in de has 1 mistake.",
    );
  });

  it("are hidden in our own words and in other errors", () => {
    const hidden = { secrets: [TOKEN], content: [] };
    for (const error of [
      new SignInExpired(`${TOKEN} is old.`),
      new TypeError(`${TOKEN} is old.`),
    ]) {
      expect(safeMessage(error, hidden)).toBe("… is old.");
    }
  });
});

describe("other messages", () => {
  const content = ["We are sold to Acme"];

  it("never quote the post", () => {
    for (const error of [
      new PostRefused("Slack says: we are sold to Acme."),
      new SyntaxError('Unexpected "We are sold to" in JSON'),
      "We are sold to Acme",
      undefined,
    ]) {
      const message = safeMessage(error, { secrets: [], content });
      expect(message).toMatch(/^[A-Z].*\.$/);
      expect(message).not.toMatch(/sold|Acme/);
    }
  });

  it("may name a host that the post links to", () => {
    const error = new PostRefused("www.example.com can't be reached.");
    const hidden = { secrets: [], content: ["See https://www.example.com/1"] };
    expect(safeMessage(error, hidden)).toBe(error.message);
  });

  it("keep the time to wait, whatever the post says", () => {
    const error = new RateLimited("Example wants fewer requests.", 30);
    for (const text of ["wants fewer requests", "retry after 30 s"]) {
      expect(safeMessage(error, { secrets: [], content: [text] })).toMatch(
        /\. retry after 30 s$/,
      );
    }
  });
});

describe("hasSecret", () => {
  it.each([
    HOOK,
    "https://hooks.example.com/catch/12345/abcdef/",
    "https://hooks.example.com/catch/12345/abcdef/result",
    "https://hooks.example.com//catch/12345//abcdef",
    "https://hooks.example.com/Catch/12345/ABCDEF",
    `https://example.com/?from=${encodeURIComponent(HOOK)}`,
    "https://example.com/?key=qwertz",
    `https://example.com/${TOKEN}`,
    `https://example.com/?t=${base64(TOKEN)}`,
    "https://example.com/s3cr3tpass-99",
  ])("finds one in %s", (address) => {
    expect(hasSecret(address, [HOOK, TOKEN, WITH_LOGIN])).toBe(true);
  });

  // As Zapier, Make, n8n, Apps Script and Pipedream give them out.
  it.each([
    "https://hooks.zapier.com/hooks/catch/1234567/bqwerty/",
    "https://hook.eu1.make.com/abcdefghijklmnopqrstuvwxyzabcdef",
    "https://hook.eu1.make.com/k3j5h2g4k3j5h2g4k3j5h2g4",
    "https://n8n.example.com/webhook/3f2b8c1e-aaaa-bbbb-cccc-0123456789ab",
    "https://script.google.com/macros/s/AKfycbxAbCdEfGh/exec",
    "https://eo1abc23def45.m.pipedream.net/",
  ])("hides %s, and all below it", (address) => {
    const { host, pathname } = new URL(address);
    const bare = pathname.replace(/\/$/, "");
    for (const link of [
      address,
      `https://${host}${bare}`,
      `https://${host.toUpperCase()}${bare}/`,
      `https://${host}${bare}/42`,
      `https://${host}${bare}?ok=1#top`,
      `https://other.example/?u=${encodeURIComponent(address)}`,
      `https://other.example/?u=${encodeURIComponent(`${address}/42`)}`,
    ]) {
      expect([link, hasSecret(link, [address])]).toEqual([link, true]);
    }
  });

  it.each([
    "https://blog.example/articles",
    "https://blog.example/api/v1/blog-posts",
    "https://blog.example/api/v12/new_items/",
  ])("hides %s itself, but not what is below it", (address) => {
    const bare = address.replace(/\/$/, "");
    for (const link of [
      bare,
      `${bare}/`,
      `${bare}?ok=1`,
      `${bare}#top`,
      `https://other.example/?u=${encodeURIComponent(bare)}`,
      `https://other.example/?u=${bare}&x=1`,
    ]) {
      expect([link, hasSecret(link, [address])]).toEqual([link, true]);
    }
    for (const link of [`${bare}/42`, `${bare}/a-title`]) {
      expect([link, hasSecret(link, [address])]).toEqual([link, false]);
    }
  });

  it("lets other addresses on the same server through", () => {
    const secrets = ["https://blog.example/api/v1/hooks?lang=de", TOKEN];
    for (const path of ["", "posts/1", "api/v1/posts/1", "de/1", "?l=de"]) {
      expect(hasSecret(`https://blog.example/${path}`, secrets)).toBe(false);
    }
  });

  it.each([
    ["?apiKey=ab1", true],
    ["?access_token=ab1", true],
    ["?sig=ab1", true],
    ["?x=abcdefgh", true],
    ["?x=ab1", false],
    ["?author=ab1", false],
    ["?design=ab1", false],
  ])("goes by the name and length of a value: %s", (query, secret) => {
    const value = query.slice(query.indexOf("=") + 1);
    const link = `https://example.com/p/${value}`;
    expect(hasSecret(link, [`https://a.example/hook/7${query}`])).toBe(secret);
  });

  it("copes with a huge secret", () => {
    const secret = `https://a.example/${"x/".repeat(200_000)}`;
    expect(hasSecret("https://a.example/1", [secret])).toBe(false);
  });
});

describe("nameOfHost", () => {
  it.each([
    ["https://hooks.zapier.com/hooks/catch/1/a", "hooks.zapier.com"],
    ["https://hook.eu1.make.com/abc", "hook.eu1.make.com"],
    ["https://my-app.example.com:8443/", "my-app.example.com:8443"],
    ["https://eo1abc23def45.m.pipedream.net", "m.pipedream.net"],
    ["https://abcdefghijklmnopq.example.net:8443", "example.net:8443"],
    ["https://n8n.io/x", "n8n.io"],
    ["http://localhost:4001/x", "localhost:4001"],
    ["http://127.0.0.1:4001/x", "127.0.0.1:4001"],
    ["http://[::1]:4001/x", "[::1]:4001"],
  ])("calls %s %s", (address, name) => {
    expect(nameOfHost(new URL(address))).toBe(name);
  });
});

describe("labelOf", () => {
  it("is one short line without credentials or the post", () => {
    const hidden = { secrets: [TOKEN], content: ["We are sold", "Rain"] };
    expect(labelOf(" post\n\0 4711 ", hidden)).toBe("post 4711");
    expect(labelOf("x".repeat(300), hidden)).toHaveLength(200);
    expect(labelOf(`${"x".repeat(198)} 👋👋`, hidden)).toBe(
      `${"x".repeat(198)} `,
    );
    for (const text of ["", TOKEN, "we-are-sold", "rain"]) {
      expect(labelOf(text, hidden)).toBe("");
    }
  });

  // The app tells accounts apart by the id, and shows the number.
  it.each([
    " (0a1b2c3d4e/4711) · 1,284 readers",
    " (0a1b2c3d4e) · number of readers unknown",
    " (782bbtaQ)",
    " · 1 reader",
  ])("shortens the names, never what stands behind them: %s", (end) => {
    const hidden = { secrets: [TOKEN], content: [] };
    const name = `Tide (north), ${"long ".repeat(60)}name`;
    const label = labelOf(`${name}${end}`, hidden);
    expect(label.length).toBeLessThanOrEqual(200);
    expect(label.startsWith("Tide (north), long long")).toBe(true);
    expect(label.endsWith(`…${end}`)).toBe(true);
    // A short one stays as it is.
    expect(labelOf(`Tide${end}`, hidden)).toBe(`Tide${end}`);
  });
});

describe("secretsOf", () => {
  const props = { key: { type: "SECRET_TEXT" }, host: { type: "SHORT_TEXT" } };

  it("finds secret fields, with or without the wrapping of a run", () => {
    const fields = { key: "k-1", host: "h" };
    expect(secretsOf(props, fields)).toEqual(["k-1"]);
    expect(secretsOf(props, { type: "CUSTOM_AUTH", props: fields })).toEqual([
      "k-1",
    ]);
  });

  it("finds tokens and passwords by name, and a secret on its own", () => {
    expect(
      secretsOf({}, { access_token: "a", data: { refresh_token: "r", x: 1 } }),
    ).toEqual(["a", "r"]);
    expect(secretsOf({}, { username: "u", password: "p" })).toEqual(["p"]);
    expect(secretsOf({}, { tokens: ["a", { of: "b" }] })).toEqual(["a", "b"]);
    expect(secretsOf({}, "alone")).toEqual(["alone"]);
  });
});

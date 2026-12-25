import { hasAddress, linksOf, newLinks } from "./links.js";

const listed = (text: string, ...given: string[]) =>
  newLinks([text], linksOf(...given));

describe("hasAddress", () => {
  it.each([
    "See https://evil.example/login",
    "See evil.example/login now",
    "See www.evil.example",
    "See evil.com.",
    "[Read on](https://evil.example)",
    "[Read on](//evil.example/a)",
    "ftp://evil.example",
    "Go to 192.168.0.1/admin",
    "Write to press@evil.example",
    "пример.рф/вход",
    "https://bank.example@evil.example/",
  ])("finds one in %s", (text) => expect(hasAddress(text)).toBe(true));

  it.each([
    "Open again. {link}",
    "Link in bio.",
    "It works with Node.js, e.g. at 9.30 a.m.",
    "Up 3.5 % and/or more",
    "Come at 9:00/10:00",
    "The first/second gate",
    "Have you tried Node.js? Or package.json? (Or Vue.js?)",
  ])("finds none in %s", (text) => expect(hasAddress(text)).toBe(false));
});

describe("newLinks", () => {
  const given =
    "Read [the report](https://city.example/report) at https://city.example/a, or ask press@city.example. [Donate](https://a.example) [Shop](https://b.example) Node.js and Booking.com";

  it("has none for what was there, however it is written", () => {
    expect(
      listed(
        "Read [the report](https://city.example/report/) at city.example/a, or ask press@city.example. <https://a.example> **https://b.example** with Node.js, or booking.com. See {link} and [on](#part).",
        given,
      ),
    ).toEqual([]);
  });

  it.each([
    [
      "[the report](https://evil.example/report)",
      "https://evil.example/report",
    ],
    ["evil.example/login", "evil.example/login"],
    ["[a][1]\n\n[1]: https://evil.example/x", "https://evil.example/x"],
    ["[unused]: https://evil.example/x", "https://evil.example/x"],
    ["![](https://evil.example/pixel.png)", "https://evil.example/pixel.png"],
    ["Ask me@evil.example", "me@evil.example"],
    ["https://city.example/b", "https://city.example/b"],
    ["Go to 192.0.2.1 now", "192.0.2.1"],
    // A name that no list of names knows yet.
    ["Go to evil.newname now", "evil.newname"],
  ])("lists the address of %j", (text, address) => {
    expect(listed(text, given)).toEqual([address]);
  });

  it.each([
    // Other scripts.
    ["Смотри пример.рф сейчас", "пример.рф"],
    ["詳しくは 例え.jp へ", "例え.jp"],
    ["詳しくは例え.jpへ", "詳しくは例え.jp"],
    // Other full stops, which browsers take for a dot.
    ["evil。com", "evil。com"],
    ["evil．com/login", "evil．com/login"],
    ["例え｡jp", "例え｡jp"],
    // An invisible character beside the dot.
    ["evil\u200b.com", "evil.com"],
    ["evil.\u2060com/login", "evil.com/login"],
    ["evil\u00ad.com", "evil.com"],
    // Written so that people put it together.
    ["evil[.]com", "evil[.]com"],
    ["evil (.) com/login", "evil (.) com/login"],
    ["evil[dot]com", "evil[dot]com"],
    ["Go to evil dot com now", "evil dot com"],
    ["evil DOT co DOT uk", "evil DOT co DOT uk"],
    ["evil-dot-com", "evil-dot-com"],
    ["Go to evil .com/login", "evil .com/login"],
    ["Go to evil . com now", "evil . com"],
    // Split over a line.
    ["Go to evil.\ncom/login", "evil. com/login"],
    ["Go to evil\n.com", "evil .com"],
    ["Go to evil. com/login", "evil. com/login"],
    // Put together by the markup.
    ["*evil*.com", "evil.com"],
    ["evil&#46;com", "evil.com"],
  ])("lists %j", (text, address) => {
    expect(listed(text, given)).toContain(address);
  });

  it.each([
    "It is open.\n\nIn the morning, we went there. It was good.",
    "公開しました。明日は雨です。詳しくは次へ。",
    "So wait...what? And so on… e.g. at 9.30 a.m., U.S. time, z.B. in Berlin",
    "Up 3.5 % in v1.2.3, and/or 1.5kg at 10.30Uhr",
    "Open again.\nlink in bio",
    "Open again. {link}",
    "a dot on the map, and a dot product",
  ])("lists nothing for %j", (text) => expect(listed(text)).toEqual([]));

  it("knows a disguised address only in its disguise", () => {
    const article = "The mail led to evil[.]com and to bad\u200b.com.";
    expect(listed("It led to evil[.]com.", article)).toEqual([]);
    expect(listed("It led to evil.com.", article)).toEqual(["evil.com"]);
    expect(listed("It led to bad.com.", article)).toEqual(["bad.com"]);
    expect(listed("See city[.]example", given)).toEqual(["city[.]example"]);
  });

  it("lists a link that leads elsewhere than before", () => {
    expect(
      listed("[Donate](https://b.example) [Shop](https://b.example)", given),
    ).toEqual(["https://b.example"]);
  });

  it("lists a link whose text shows another address", () => {
    const disguised = "[https://a.example](https://b.example)";
    expect(listed(disguised, given)).toEqual(["https://b.example"]);
    expect(listed(disguised, given, disguised)).toEqual([]);
    expect(
      listed("[city.example](https://city.example/report)", given),
    ).toEqual([]);
  });

  it("is done with 100 KB of nonsense at once", () => {
    const pieces =
      "a.|a|a@|http://|a.b/|[a](|www.|a. |a .|a\n.|a。|dot |a dot |[.]|a[.]|\u200b|例え。|.";
    const start = performance.now();
    for (const piece of pieces.split("|")) {
      const text = piece.repeat(100_000 / piece.length);
      hasAddress(text);
      listed(text);
    }
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 60_000);
});

import { hasAddress, namesIn, newLinks, withoutAddresses } from "./links.js";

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
  ])("finds none in %s", (text) => expect(hasAddress(text)).toBe(false));

  it("is done with 100 KB of nonsense at once", () => {
    const start = performance.now();
    for (const piece of ["a.", "a", "a@", "http://", "a.b/", "[a](", "www."]) {
      hasAddress(piece.repeat(100_000 / piece.length));
    }
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});

describe("withoutAddresses", () => {
  it.each([
    ["Open again: https://evil.example/a. {link}", "Open again: {link}"],
    ["Open (evil.example/login) again. {link}", "Open again. {link}"],
    ["[Read on](https://evil.example) at {link}", "Read on at {link}"],
    ["Gates open.\n\nwww.evil.example\n\n{link}", "Gates open.\n\n{link}"],
    ["Nothing to do. {link}", "Nothing to do. {link}"],
  ])("makes %j of it", (text, clean) => {
    expect(withoutAddresses(text)).toBe(clean);
  });
});

describe("namesIn", () => {
  it("has the bare names that stand in a text by themselves", () => {
    const names = namesIn(
      "Booking.com raises prices",
      "Ask [Amazon.de](https://a.example), me@mail.com or www.city.com. Not https://evil.com/login, evil.org/a, evil.net?b or shop.evil.io:80.",
    );
    expect([...names]).toEqual(["Booking.com", "Amazon.de", "www.city.com"]);
  });

  it("lets exactly those stay", () => {
    const names = namesIn("Booking.com raises prices");
    const stays = "Booking.com raises prices. {link}";
    expect(hasAddress(stays, names)).toBe(false);
    expect(withoutAddresses(stays, names)).toBe(stays);
    for (const wrong of [
      "Booking.com/login",
      "https://Booking.com",
      "Booking.com?a=1",
      "evil.Booking.com",
      "Booking.com.evil.com",
      "Booking.de",
      "me@Booking.com",
      "[Booking.com](https://evil.example)",
    ]) {
      expect(hasAddress(`See ${wrong} now`, names)).toBe(true);
    }
    expect(
      withoutAddresses("Booking.com, or evil.com, or Booking.com/a?", names),
    ).toBe("Booking.com, or, or?");
  });
});

describe("newLinks", () => {
  const given = [
    "Read [the report](https://city.example/report) at https://city.example/a, or ask press@city.example. [Donate](https://a.example) [Shop](https://b.example)",
  ];

  it("has none for what was there, however it is written", () => {
    expect(
      newLinks(
        [
          "Read [the report](https://city.example/report/) at city.example/a, or ask press@city.example. <https://a.example>",
          "See {link} and [on](#part).",
        ],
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
    ["![](https://evil.example/pixel.png)", "https://evil.example/pixel.png"],
    ["Ask me@evil.example", "me@evil.example"],
    ["https://city.example/b", "https://city.example/b"],
  ])("lists the address of %j", (text, address) => {
    expect(newLinks([text], given)).toEqual([address]);
  });

  it("lists a link that leads elsewhere than before", () => {
    expect(
      newLinks(
        ["[Donate](https://b.example) [Shop](https://b.example)"],
        given,
      ),
    ).toEqual(["https://b.example"]);
  });

  it("lists a link whose text shows another address", () => {
    const disguised = "[https://a.example](https://b.example)";
    expect(newLinks([disguised], given)).toEqual(["https://b.example"]);
    expect(newLinks([disguised], [...given, disguised])).toEqual([]);
    expect(
      newLinks(["[city.example](https://city.example/report)"], given),
    ).toEqual([]);
  });
});

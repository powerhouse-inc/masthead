import { UnsafeAddress } from "../../../lib/safe-fetch.js";
import { refusal } from "../testing.js";
import { checkedLink } from "./links.js";

const letter = {
  name: "Letter",
  settings: [{ key: "address", value: "https://daily.substack.com" }],
};
const hook = { name: "Hook", settings: [] };
const LINK = "https://daily.substack.com/p/our-day?utm_source=a&b=2#top";

type Fetch = NonNullable<Parameters<typeof checkedLink>[3]>;
const page = (status = 200, url = LINK) =>
  vi.fn<Fetch>(() =>
    Promise.resolve({ answer: new Response(null, { status }), url }),
  );
let ids = 0;
/** Somebody else each time, whom nobody has asked anything yet. */
const newKey = () => `person-${++ids}`;
const check = (
  link: string,
  {
    channel = letter,
    fetchPage = page(200, link.trim()),
    hasOpened = false,
    key = newKey(),
  } = {},
) => checkedLink(link, channel, { hasOpened, key }, fetchPage);

describe("a pasted link", () => {
  it("is kept as it is, tracking included", async () => {
    const fetchPage = page();
    expect(await check(`  ${LINK}\n`, { fetchPage })).toBe(LINK);
    expect(fetchPage).toHaveBeenCalledWith(LINK);
    // In the one form that everybody reads the same.
    expect(await check("https:daily.substack.com/p/ü")).toBe(
      "https://daily.substack.com/p/%C3%BC",
    );
  });

  it("needs a person's word if the channel has no address to compare with", async () => {
    const link = "https://a.example/1";
    const all = { channel: hook, key: newKey() };
    // Said before anybody has asked, it is no answer.
    for (const hasOpened of [true, false]) {
      const other = { ...all, key: newKey(), hasOpened };
      await expect(check(link, other)).rejects.toMatchObject(
        refusal("LINK_UNSURE", /this link is on a\.example.*private window/),
      );
    }
    await expect(check(link, all)).rejects.toMatchObject(
      refusal("LINK_UNSURE", /a\.example/),
    );
    // About this link, and not about another one.
    await expect(
      check("https://evil.example/1", { ...all, hasOpened: true }),
    ).rejects.toMatchObject(refusal("LINK_UNSURE", /evil\.example/));
    expect(await check(link, { ...all, hasOpened: true })).toBe(link);
    // And only for a while.
    const again = { ...all, hasOpened: true };
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 25 * 3600_000 });
    await expect(check(link, again)).rejects.toMatchObject(
      refusal("LINK_UNSURE", /a\.example/),
    );
    vi.useRealTimers();
  });

  it("can be a plain one of WordPress, which has its post in the query", async () => {
    const link = "https://daily.substack.com/?p=12";
    expect(await check(link)).toBe(link);
  });

  it.each([
    ["http://daily.substack.com/p/a", /start with https/],
    ["not a link", /start with https/],
    ["javascript:alert(1)", /start with https/],
    ["https://ada:secret@daily.substack.com/p/a", /password/],
    ["https://daily.substack.com/p/our day", /a space/],
    ["https://daily.substack.com/p/{link}", /\{link\} in it/],
    ["https://daily.substack.com/", /start page/],
    ["https://daily.substack.com/?utm_source=x", /start page/],
    ["https://daily.substack.com.evil.example/p/a", /isn't on https:\/\/daily/],
    ["https://other.substack.com/p/a", /address that is set for Letter/],
    ["https://daily.substack.com/publish/post/123", /draft or a preview/],
    ["https://daily.substack.com/p/a?preview=true", /draft or a preview/],
    ["https://daily.substack.com/p/123/edit", /draft or a preview/],
    ["https://daily.substack.com/p/a?draftPostId=1", /draft or a preview/],
  ])("can't be %s", async (link, why) => {
    const fetchPage = page();
    const all = { fetchPage, hasOpened: true };
    await expect(check(link, all)).rejects.toMatchObject(refusal("LINK", why));
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("isn't taken for a draft because of a word in it", async () => {
    for (const path of ["p/the-draft", "p/preview-of-2027", "p/a?q=draft"]) {
      const link = `https://daily.substack.com/${path}`;
      await expect(check(link)).resolves.toBe(link);
    }
  });

  it.each([
    [404, LINK, /nothing at this link/],
    [410, LINK, /nothing at this link/],
    [200, "https://substack.com/sign-in?redirect=x", /asks readers to sign in/],
    [200, "https://daily.substack.com/preview/1", /leads to a draft/],
    [
      200,
      "https://daily.substack.com/?utm_source=x",
      /leads to the start page/,
    ],
  ])("has to answer (%d, %s)", async (status, url, why) => {
    const all = { fetchPage: page(status, url), hasOpened: true };
    await expect(check(LINK, all)).rejects.toMatchObject(refusal("LINK", why));
  });

  it.each([
    [letter, LINK, "https://other.example/p/our-day"],
    [hook, "https://a.example/1", "https://other.example/1"],
  ])(
    "that ends on another server is asked about",
    async (channel, link, end) => {
      const all = { channel, key: newKey(), fetchPage: page(200, end) };
      await expect(check(link, all)).rejects.toMatchObject(
        refusal("LINK_UNSURE", /^This link leads on to other\.example\. /),
      );
      expect(await check(link, { ...all, hasOpened: true })).toBe(link);
    },
  );

  it("can't end on the start page of another server", async () => {
    const fetchPage = page(200, "https://substack.com/?from=x");
    await expect(
      check(LINK, { fetchPage, hasOpened: true }),
    ).rejects.toMatchObject(refusal("LINK", /leads to the start page/));
  });

  it("may end with or without a www", async () => {
    const fetchPage = page(200, LINK.replace("daily", "www.daily"));
    expect(await check(LINK, { fetchPage })).toBe(LINK);
  });

  it("can be a person's word where the server lets nobody look", async () => {
    const closed = vi.fn<Fetch>(() => Promise.reject(new Error("reset")));
    for (const fetchPage of [page(403), page(429), page(503), closed]) {
      const all = { fetchPage, key: newKey() };
      // The first time, nobody was asked, whatever the app says.
      await expect(
        check(LINK, { ...all, hasOpened: true }),
      ).rejects.toMatchObject(refusal("LINK_UNSURE", /private window/));
      await expect(check(LINK, all)).rejects.toMatchObject(
        refusal("LINK_UNSURE", /private window/),
      );
      await expect(check(LINK, { ...all, hasOpened: true })).resolves.toBe(
        LINK,
      );
    }
  });

  it("can't lead into the Switchboard's own network", async () => {
    const error = new UnsafeAddress("This address isn't public.");
    const fetchPage = vi.fn<Fetch>(() => Promise.reject(error));
    await expect(
      check(LINK, { fetchPage, hasOpened: true }),
    ).rejects.toMatchObject(refusal("LINK", /isn't public/));
  });
});

describe("the blog's own link, where Masthead can't look itself", () => {
  const own = { ...letter, name: "the blog", isOwn: true };
  it.each([
    [
      "the name leads into the network",
      () => Promise.reject(new UnsafeAddress("It is a private address.")),
    ],
    [
      "another server answers here than for readers",
      () =>
        Promise.resolve({
          answer: new Response(null, { status: 404 }),
          url: LINK,
        }),
    ],
  ])("counts by a person's word: %s", async (_, answer) => {
    const all = { key: newKey(), fetchPage: vi.fn<Fetch>(answer) };
    await expect(check(LINK, { ...all, channel: own })).rejects.toMatchObject(
      refusal("LINK_UNSURE", /private window/),
    );
    expect(await check(LINK, { ...all, channel: own, hasOpened: true })).toBe(
      LINK,
    );
    // Of any other channel, that is a no.
    await expect(
      check(LINK, { ...all, hasOpened: true }),
    ).rejects.toMatchObject({ extensions: { code: "LINK" } });
  });
});

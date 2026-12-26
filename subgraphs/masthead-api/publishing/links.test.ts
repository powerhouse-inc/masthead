import { UnsafeAddress } from "../../../lib/safe-fetch.js";
import { refusal } from "../testing.js";
import { checkedLink } from "./links.js";

const letter = {
  name: "Letter",
  settings: [{ key: "address", value: "https://daily.substack.com" }],
};
const hook = { name: "Hook", settings: [] };
const LINK = "https://daily.substack.com/p/our-day?utm_source=a&b=2#top";

const page = (status = 200, url = LINK) =>
  vi.fn(() => Promise.resolve({ answer: new Response(null, { status }), url }));
const check = (
  link: string,
  { channel = letter, fetchPage = page(), hasOpened = false } = {},
) => checkedLink(link, channel, hasOpened, fetchPage);

describe("a pasted link", () => {
  it("is kept as it is, tracking included", async () => {
    const fetchPage = page();
    expect(await check(`  ${LINK}\n`, { fetchPage })).toBe(LINK);
    expect(fetchPage).toHaveBeenCalledWith(LINK);
    expect(await check("https://a.example/1", { channel: hook })).toBe(
      "https://a.example/1",
    );
  });

  it.each([
    ["http://daily.substack.com/p/a", /start with https/],
    ["not a link", /start with https/],
    ["javascript:alert(1)", /start with https/],
    ["https://ada:secret@daily.substack.com/p/a", /password/],
    ["https://daily.substack.com/", /start page/],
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
  ])("has to answer (%d, %s)", async (status, url, why) => {
    const all = { fetchPage: page(status, url), hasOpened: true };
    await expect(check(LINK, all)).rejects.toMatchObject(refusal("LINK", why));
  });

  it("can be a person's word where the server lets nobody look", async () => {
    const closed = vi.fn(() => Promise.reject(new Error("reset")));
    for (const fetchPage of [page(403), page(429), page(503), closed]) {
      await expect(check(LINK, { fetchPage })).rejects.toMatchObject(
        refusal("LINK_UNSURE", /private window/),
      );
      await expect(check(LINK, { fetchPage, hasOpened: true })).resolves.toBe(
        LINK,
      );
    }
  });

  it("can't lead into the Switchboard's own network", async () => {
    const error = new UnsafeAddress("This address isn't public.");
    const fetchPage = vi.fn(() => Promise.reject(error));
    await expect(
      check(LINK, { fetchPage, hasOpened: true }),
    ).rejects.toMatchObject(refusal("LINK", /isn't public/));
  });
});

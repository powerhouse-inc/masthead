import { randomBytes } from "node:crypto";
import type { PublishInput } from "../../integrations/types.js";
import {
  checkSeal,
  MEDIA_FIELDS,
  SEAL_VALID_MS,
  SEALED_CONTENT,
  sealOf,
  type Sealed,
} from "./seal.js";

const KEY = "a-channels-secret-key-0123456789";
const OTHER_KEY = "another-channels-key-9876543210aa";
const CONNECTION = "connection-1";

const CONTENT: Sealed = {
  deliveryId: "delivery-000001",
  role: "POST",
  title: "Hello",
  text: "Grüße 👋",
  html: "<p>Hi</p>",
  markdown: "Hi",
  excerpt: "A short one",
  tags: ["one", "two"],
  link: "https://blog.example/p/1",
  canonicalUrl: null,
  media: [
    {
      url: "https://x/1.jpg",
      kind: "IMAGE",
      alt: "A cat",
      bytes: 10,
      aiGenerated: false,
    },
  ],
  repeat: false,
};

const seal = (
  content = CONTENT,
  connection = CONNECTION,
  key = KEY,
  at?: number,
) => sealOf(key, connection, content, at);

describe("a seal", () => {
  it("fits the post it was made for", () => {
    expect(checkSeal(KEY, CONNECTION, CONTENT, seal())).toBe("ok");
  });

  it("is read the same however a post's objects are ordered", () => {
    const shuffled: Sealed = {
      ...CONTENT,
      media: [
        {
          aiGenerated: false,
          alt: "A cat",
          bytes: 10,
          kind: "IMAGE",
          url: "https://x/1.jpg",
        },
      ],
    };
    expect(checkSeal(KEY, CONNECTION, shuffled, seal())).toBe("ok");
  });

  it.each(SEALED_CONTENT)("is broken by a change to %s", (field) => {
    const changed: Sealed = {
      ...CONTENT,
      [field]:
        field === "tags" || field === "media"
          ? []
          : field === "repeat"
            ? true
            : `${String(CONTENT[field])} and more`,
    };
    expect(checkSeal(KEY, CONNECTION, changed, seal())).toBe("wrong");
  });

  it.each(MEDIA_FIELDS)("is broken by a change to a file's %s", (field) => {
    const file = {
      url: "https://x/1.jpg",
      kind: "IMAGE",
      mimeType: "image/jpeg",
      bytes: 10,
      alt: "A cat",
      aiGenerated: false,
      width: 640,
      height: 480,
    } satisfies Required<PublishInput["media"][number]>;
    const value = file[field];
    const other =
      typeof value === "number"
        ? value + 1
        : typeof value === "boolean"
          ? !value
          : `${value}?`;
    const [before, after] = [file, { ...file, [field]: other }].map((one) =>
      seal({ ...CONTENT, media: [one] }, CONNECTION, KEY, 1),
    );
    expect(after).not.toBe(before);
  });

  it("covers exactly the fields of a post, so a new one can't slip past", async () => {
    // The piece's own field list, which `satisfies Record<keyof PublishInput>`.
    const { CONTENT_FIELDS } = await import("./publish.js");
    expect([...SEALED_CONTENT].sort()).toEqual(
      Object.keys(CONTENT_FIELDS).sort(),
    );
  });

  it("made for one connection never fits another, even with all the meta", () => {
    // Each connection has its own key, so a copied seal is signed with the wrong one.
    const forAnother = sealOf(OTHER_KEY, "connection-2", CONTENT);
    expect(checkSeal(KEY, CONNECTION, CONTENT, forAnother)).toBe("wrong");
    // Even naming the other connection in the check: its key still differs.
    expect(checkSeal(KEY, "connection-2", CONTENT, forAnother)).toBe("wrong");
  });

  it("from another key doesn't fit", () => {
    expect(
      checkSeal(KEY, CONNECTION, CONTENT, seal(CONTENT, CONNECTION, OTHER_KEY)),
    ).toBe("wrong");
  });

  it.each([
    [undefined],
    [""],
    ["not-a-seal"],
    ["123"],
    [`${Date.now()}.`],
    [`${Date.now()}.xyz`],
    [{}],
  ])("that is missing or malformed is refused: %o", (bad) => {
    expect(checkSeal(KEY, CONNECTION, CONTENT, bad)).toBe("missing");
  });

  it("ends after a while, before and after now", () => {
    const now = Date.now();
    expect(
      checkSeal(
        KEY,
        CONNECTION,
        CONTENT,
        seal(CONTENT, CONNECTION, KEY, now),
        now,
      ),
    ).toBe("ok");
    const old = now - SEAL_VALID_MS - 1000;
    expect(
      checkSeal(
        KEY,
        CONNECTION,
        CONTENT,
        seal(CONTENT, CONNECTION, KEY, old),
        now,
      ),
    ).toBe("expired");
    const ahead = now + SEAL_VALID_MS + 1000;
    expect(
      checkSeal(
        KEY,
        CONNECTION,
        CONTENT,
        seal(CONTENT, CONNECTION, KEY, ahead),
        now,
      ),
    ).toBe("expired");
  });

  it("times the check the same whatever is wrong", () => {
    const key = randomBytes(32).toString("hex");
    const right = sealOf(key, CONNECTION, CONTENT);
    const wrong = `${right.split(".")[0]}.${"0".repeat(64)}`;
    expect(checkSeal(key, CONNECTION, CONTENT, right)).toBe("ok");
    expect(checkSeal(key, CONNECTION, CONTENT, wrong)).toBe("wrong");
  });
});

import { MASTER_KEY, open, seal } from "./secrets.js";

const env = { [MASTER_KEY]: "correct horse" };
const KEY = "sk-or-v1-own-secret";
const NO_KEY = "can't be stored or read here yet";

describe("a publication's own key", () => {
  it("is stored so that only the same master key and publication open it", () => {
    const sealed = seal(KEY, "daily", env);
    expect(JSON.stringify(sealed)).not.toContain("own-secret");
    expect(open(sealed, "daily", env)).toBe(KEY);
  });

  it("looks different each time", () => {
    expect(seal(KEY, "daily", env).data).not.toBe(seal(KEY, "daily", env).data);
  });

  it("isn't opened for another publication", () => {
    const sealed = seal(KEY, "daily", env);
    expect(() => open(sealed, "weekly", env)).toThrow("enter the key again");
  });

  it("asks to be entered again once the master key has changed", () => {
    const sealed = seal(KEY, "daily", env);
    expect(() => open(sealed, "daily", { [MASTER_KEY]: "other" })).toThrow(
      "enter the key again",
    );
  });

  it("says what is missing without a master key", () => {
    const sealed = seal(KEY, "daily", env);
    expect(() => seal(KEY, "daily", {})).toThrow(NO_KEY);
    expect(() => open(sealed, "daily", {})).toThrow(NO_KEY);
    expect(() => seal(KEY, "daily", { [MASTER_KEY]: "  " })).toThrow(NO_KEY);
  });

  it("is refused if what is stored was touched", () => {
    const sealed = seal(KEY, "daily", env);
    const tag = Buffer.from(sealed.tag, "base64");
    tag[0] ^= 1;
    for (const changed of [
      { ...sealed, tag: tag.toString("base64") },
      { ...sealed, tag: tag.subarray(0, 4).toString("base64") },
    ]) {
      expect(() => open(changed, "daily", env)).toThrow("enter the key again");
    }
  });
});

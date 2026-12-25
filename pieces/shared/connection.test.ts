import { connectionChecks } from "./connection.js";
import { PostRefused } from "./errors.js";

const auth = { address: "https://example.com", token: "tok_4711-geheim" };

const checks = (
  check: () => Promise<unknown>,
  account = () => Promise.resolve("@me"),
) =>
  connectionChecks<typeof auth>({
    props: {
      address: { type: "SHORT_TEXT" },
      token: { type: "SECRET_TEXT" },
    },
    check,
    account,
  });

describe("connectionChecks", () => {
  it("passes when the check doesn't throw", async () => {
    const check = vi.fn(() => Promise.resolve());
    const { validate, getConnectionIdentifier } = checks(check);
    await expect(validate({ auth })).resolves.toEqual({ valid: true });
    expect(check).toHaveBeenCalledExactlyOnceWith(auth);
    await expect(getConnectionIdentifier({ auth })).resolves.toBe("@me");
  });

  it("says why it failed, without the secret", async () => {
    const { validate } = checks(() =>
      Promise.reject(new PostRefused("No.", `Example knows no ${auth.token}`)),
    );
    await expect(validate({ auth })).resolves.toEqual({
      valid: false,
      error: "No. It said: Example knows no ….",
    });
  });

  it("says what to do when there was no clear answer", async () => {
    const { validate } = checks(() =>
      Promise.reject(new Error("The connection to example.com failed.")),
    );
    await expect(validate({ auth })).resolves.toEqual({
      valid: false,
      error:
        "The connection to example.com failed. Check what you entered, or try again later.",
    });
  });

  it("cleans the account's name", async () => {
    const nameFor = (account: string) =>
      checks(
        () => Promise.resolve(),
        () => Promise.resolve(account),
      ).getConnectionIdentifier({ auth });
    await expect(nameFor(" @me\n ")).resolves.toBe("@me");
    await expect(nameFor(auth.token)).resolves.toBeUndefined();
    await expect(nameFor("")).resolves.toBeUndefined();
  });

  // The engine writes such an error to its log.
  it("keeps quiet when the account's name can't be read", async () => {
    const { getConnectionIdentifier } = checks(
      () => Promise.resolve(),
      () => Promise.reject(new Error(auth.token)),
    );
    await expect(getConnectionIdentifier({ auth })).resolves.toBeUndefined();
  });

  // Without a name the engine keeps the old one, which may tell an old size.
  it("replaces a name that may no longer be true", async () => {
    for (const account of [
      () => Promise.reject(new Error("No")),
      () => Promise.resolve(auth.token),
    ]) {
      const { getConnectionIdentifier } = connectionChecks<typeof auth>({
        props: { token: { type: "SECRET_TEXT" } },
        check: () => Promise.resolve(),
        account,
        unknown: "Nobody knows",
      });
      await expect(getConnectionIdentifier({ auth })).resolves.toBe(
        "Nobody knows",
      );
    }
  });
});

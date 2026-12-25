import { connectionChecks } from "./connection.js";
import { PostRefused } from "./errors.js";

const auth = { address: "https://example.com", token: "tok_4711-geheim" };

const checks = (
  check: () => Promise<unknown>,
  account = () => Promise.resolve("@me"),
) =>
  connectionChecks<typeof auth>({
    secrets: ({ token }) => [token],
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
      Promise.reject(new PostRefused(`Example knows no ${auth.token}.`)),
    );
    await expect(validate({ auth })).resolves.toEqual({
      valid: false,
      error: "Example knows no ….",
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

  // The engine writes such an error to its log.
  it("keeps quiet when the account's name can't be read", async () => {
    const { getConnectionIdentifier } = checks(
      () => Promise.resolve(),
      () => Promise.reject(new Error(auth.token)),
    );
    await expect(getConnectionIdentifier({ auth })).resolves.toBeUndefined();
  });
});

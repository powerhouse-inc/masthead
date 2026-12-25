import {
  afterPosting,
  isCertain,
  PostRefused,
  RateLimited,
  SignInExpired,
} from "./errors.js";

describe("the errors a piece throws by name", () => {
  it("have the names Masthead knows", () => {
    expect(new PostRefused("No.").name).toBe("PostRefused");
    expect(new RateLimited("Slow down.", 1).name).toBe("RateLimited");
    expect(new SignInExpired("Renew it.").name).toBe("SignInExpired");
  });

  it.each([
    [30, "retry after 30 s"],
    [0.2, "retry after 1 s"],
    [-5, "retry after 1 s"],
    [Number.NaN, "retry after 300 s"],
    [10 ** 9, "retry after 86400 s"],
    [undefined, "retry after 300 s"],
  ])("a rate limit of %s ends with %s", (seconds, end) => {
    const { message } = new RateLimited("Too many requests.", seconds);
    expect(message).toBe(`Too many requests. ${end}`);
  });
});

describe("afterPosting", () => {
  it("gives back what the function returns", async () => {
    await expect(afterPosting(() => "ok")).resolves.toBe("ok");
    await expect(afterPosting(() => Promise.resolve("ok"))).resolves.toBe("ok");
  });

  it.each([
    new PostRefused("No."),
    new RateLimited("Slow down.", 30),
    new SignInExpired("Renew it."),
    Object.assign(new Error("By hand."), { name: "PostRefused" }),
  ])("turns $name into an unclear error", async (thrown) => {
    const error = await afterPosting(() => {
      throw thrown;
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(isCertain(error)).toBe(false);
    expect((error as Error).message).toContain("may be online");
  });

  it("says what may be online, if it isn't this post", async () => {
    const error = afterPosting(
      () => Promise.reject(new PostRefused("No.")),
      "An earlier try may have worked.",
    );
    await expect(error).rejects.toMatchObject({
      name: "Unclear",
      message: "An earlier try may have worked. No.",
    });
  });

  it("keeps the platform's own words apart", async () => {
    const thrown = new PostRefused("No.", "Too long");
    await expect(
      afterPosting(() => Promise.reject(thrown)),
    ).rejects.toMatchObject({ name: "Unclear", said: "Too long" });
  });

  it("leaves every other error as it is", async () => {
    const thrown = new TypeError("Something else.");
    await expect(afterPosting(() => Promise.reject(thrown))).rejects.toBe(
      thrown,
    );
  });
});

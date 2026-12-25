import { buttondown } from "./module.js";

describe("the Buttondown module", () => {
  it("sends the whole post to all subscribers, as the main place or a copy", () => {
    expect(buttondown.category).toBe("newsletter");
    expect(buttondown.content).toMatchObject({
      shape: "article",
      roles: ["MAIN", "COPY"],
      audience: true,
      canonical: true,
      // The archive can be switched off.
      returnsLink: "sometimes",
      image: { use: "optional" },
      video: { use: "none" },
    });
  });

  it("says that an email can't be taken back, and what the key may do", () => {
    const notes = buttondown.notes.join("\n");
    expect(notes).toMatch(/can't be taken back/);
    expect(notes).toMatch(/100 subscribers/);
    expect(notes).toMatch(/test mode/i);
    expect(notes).toMatch(/don't edit, rename or duplicate/);
  });
});

import { mailchimp } from "./module.js";

describe("the Mailchimp module", () => {
  it("sends the whole post to an audience, as the main place or a copy", () => {
    expect(mailchimp.category).toBe("newsletter");
    expect(mailchimp.content).toMatchObject({
      shape: "article",
      roles: ["MAIN", "COPY"],
      audience: true,
      canonical: true,
      links: "clickable",
      image: { use: "optional" },
      video: { use: "none" },
    });
  });

  it("says that an email can't be taken back, and that keys expire", () => {
    const notes = mailchimp.notes.join("\n");
    expect(notes).toMatch(/can’t be taken back/);
    expect(notes).toMatch(/after a year/);
    expect(notes).toMatch(/150 characters/);
    expect(notes).toMatch(/don’t edit, rename or duplicate/);
  });
});

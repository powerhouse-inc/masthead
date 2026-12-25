import { mediumImport } from "./module.js";

describe("the Medium import module", () => {
  it("is a hand-off for a copy of a post that is online", () => {
    expect(mediumImport.content).toMatchObject({
      roles: ["COPY"],
      returnsLink: "sometimes",
      canonical: true,
      video: { use: "none" },
    });
    expect(mediumImport.delivery).toMatchObject({
      kind: "handoff",
      openUrl: "https://medium.com/p/import",
    });
  });

  it("says what a person does", () => {
    expect(mediumImport.notes.join(" ")).toMatch(/imports.*brings back/);
  });

  it("says what to do after Import, and if it fails", () => {
    const { delivery } = mediumImport;
    const steps = delivery.kind === "handoff" ? delivery.steps.join(" ") : "";
    expect(steps).toMatch(/See your story.*draft.*topics.*If the import fails/);
  });
});

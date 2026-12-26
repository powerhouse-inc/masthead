import { substack } from "./module.js";

describe("the Substack module", () => {
  it("is a hand-off for the main place or a copy", () => {
    expect(substack.content).toMatchObject({
      roles: ["MAIN", "COPY"],
      returnsLink: "sometimes",
      canonical: false,
      image: { use: "optional" },
      video: { use: "none" },
    });
    expect(substack.delivery).toMatchObject({
      kind: "handoff",
      openUrl: "https://substack.com/",
    });
  });

  it("names all that has to go there, also the summary", () => {
    const { delivery } = substack;
    const steps = delivery.kind === "handoff" ? delivery.steps.join(" ") : "";
    expect(steps).toMatch(/title.*summary.*subtitle.*text.*image/);
  });

  it("says that a person pastes the text and brings back the link", () => {
    expect(substack.notes.join(" ")).toMatch(
      /no official way to post from outside.*paste.*link/,
    );
  });
});

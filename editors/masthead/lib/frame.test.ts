import { describe, expect, it } from "vitest";
import { formAt } from "./frame.js";

describe("the form of the frame", () => {
  it("is a drawer as long as the app is as narrow as a phone", () => {
    expect([320, 390, 760].map(formAt)).toEqual(["phone", "phone", "phone"]);
  });

  it("is a rail on a tablet and in a narrow window", () => {
    expect([761, 768, 1024, 1099].map(formAt)).toEqual(
      Array.from({ length: 4 }, () => "rail"),
    );
  });

  it("is the whole sidebar once a screen still has room beside it", () => {
    expect([1100, 1180, 1440, 1920].map(formAt)).toEqual(
      Array.from({ length: 4 }, () => "wide"),
    );
  });
});

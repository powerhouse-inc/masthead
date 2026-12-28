import { describe, expect, it } from "vitest";
import { placeBeside } from "./float.js";

const screen = { width: 1000, height: 800 };
const menu = { width: 300, height: 200 };
const box = (left: number, top: number) => ({
  left,
  top,
  right: left + 100,
  bottom: top + 40,
});

describe("where a menu goes", () => {
  it("is below what opened it, in line with one of its edges", () => {
    const button = box(400, 100);
    expect(placeBeside(button, menu, screen, "start")).toEqual({
      left: 400,
      top: 148,
    });
    expect(placeBeside(button, menu, screen, "end").left).toBe(200);
    expect(placeBeside(button, menu, screen, "center").left).toBe(300);
  });

  it("stays inside the window at every edge", () => {
    expect(placeBeside(box(950, 100), menu, screen, "start").left).toBe(688);
    expect(placeBeside(box(0, 100), menu, screen, "end").left).toBe(12);
  });

  it("goes above where there is no room below", () => {
    expect(placeBeside(box(400, 700), menu, screen, "start").top).toBe(492);
  });

  it("covers what opened it rather than leaving the window", () => {
    const low = { width: 1000, height: 230 };
    expect(placeBeside(box(400, 100), menu, low, "start").top).toBe(18);
  });

  it("goes to the right of a sign, level with it, and stays in the window", () => {
    const tip = { width: 80, height: 24 };
    expect(placeBeside(box(10, 100), tip, screen, "beside")).toEqual({
      left: 118,
      top: 108,
    });
    expect(placeBeside(box(10, 780), tip, screen, "beside").top).toBe(764);
  });
});

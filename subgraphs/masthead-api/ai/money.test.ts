import { formatUsd, fromMicros, toMicros } from "./money.js";

describe("micro-dollars", () => {
  it("are whole, without the noise of floats", () => {
    expect(toMicros(0.1)).toBe(100_000);
    expect(toMicros(0.1 + 0.2)).toBe(300_000);
    expect(toMicros(1.1)).toBe(1_100_000);
    expect(toMicros(20)).toBe(20_000_000);
  });

  it("round up what is smaller than one", () => {
    expect(toMicros(0.000_000_1)).toBe(1);
    expect(toMicros(0.010_000_4)).toBe(10_001);
    expect(toMicros(0)).toBe(0);
  });

  it("go back to dollars", () => {
    expect(fromMicros(507_600)).toBe(0.5076);
  });

  it("are shown rounded up to the cent", () => {
    expect(formatUsd(0.5076)).toBe("$0.51");
    expect(formatUsd(0.000_001)).toBe("$0.01");
    expect(formatUsd(20)).toBe("$20.00");
    expect(formatUsd(0)).toBe("$0.00");
  });
});

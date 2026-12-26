import { nextFreeSlots, slotAt, slotTimes } from "./slots.js";

const slot = (id: string, weekday: number, time: string) => ({
  id,
  weekday,
  time,
});

/** The times as `slotId at`, which reads well in a failure. */
const listed = (times: { slotId: string; at: Date }[]) =>
  times.map(({ slotId, at }) => `${slotId} ${at.toISOString()}`);

const between = (
  slots: ReturnType<typeof slot>[],
  timezone: string,
  from: string,
  to: string,
) => listed(slotTimes(slots, timezone, new Date(from), new Date(to)));

describe("slotTimes", () => {
  it("repeats weekly in the publication's time zone", () => {
    expect(
      between(
        [slot("mon", 1, "09:00")],
        "Europe/Berlin",
        "2027-01-01T00:00:00Z",
        "2027-01-19T00:00:00Z",
      ),
    ).toEqual([
      "mon 2027-01-04T08:00:00.000Z",
      "mon 2027-01-11T08:00:00.000Z",
      "mon 2027-01-18T08:00:00.000Z",
    ]);
  });

  it("moves a time the clock change skips to the first minute after it", () => {
    expect(
      between(
        [slot("a", 7, "02:30")],
        "Europe/Berlin",
        "2027-03-27T00:00:00Z",
        "2027-03-29T00:00:00Z",
      ),
      // 03:00 in Berlin.
    ).toEqual(["a 2027-03-28T01:00:00.000Z"]);
  });

  it("runs a repeated time once, the first time", () => {
    expect(
      between(
        [slot("a", 7, "02:30")],
        "Europe/Berlin",
        "2027-10-30T00:00:00Z",
        "2027-11-01T00:00:00Z",
      ),
    ).toEqual(["a 2027-10-31T00:30:00.000Z"]);
  });

  it("includes `from` and leaves out `to`", () => {
    const slots = [slot("a", 1, "09:00")];
    expect(
      between(
        slots,
        "Europe/Berlin",
        "2027-01-04T08:00:00Z",
        "2027-01-11T08:00:00Z",
      ),
    ).toEqual(["a 2027-01-04T08:00:00.000Z"]);
  });

  it("sorts by time", () => {
    expect(
      between(
        [
          slot("sun", 7, "10:00"),
          slot("late", 1, "18:00"),
          slot("early", 1, "07:00"),
        ],
        "UTC",
        "2027-01-04T00:00:00Z",
        "2027-01-11T00:00:00Z",
      ),
    ).toEqual([
      "early 2027-01-04T07:00:00.000Z",
      "late 2027-01-04T18:00:00.000Z",
      "sun 2027-01-10T10:00:00.000Z",
    ]);
  });

  it("finds a slot whose local day is another day in UTC", () => {
    expect(
      between(
        [slot("a", 1, "00:30")],
        "Pacific/Auckland",
        "2027-01-03T11:00:00Z",
        "2027-01-03T12:00:00Z",
      ),
    ).toEqual(["a 2027-01-03T11:30:00.000Z"]);
  });

  it("keeps the same UTC time all year without clock changes", () => {
    const slots = [slot("a", 7, "02:30")];
    expect(
      between(
        slots,
        "Asia/Tokyo",
        "2027-03-27T00:00:00Z",
        "2027-03-28T00:00:00Z",
      ),
    ).toEqual(["a 2027-03-27T17:30:00.000Z"]);
  });

  it("handles a half-hour offset", () => {
    expect(
      between(
        [slot("a", 1, "09:00")],
        "Asia/Kolkata",
        "2027-01-04T00:00:00Z",
        "2027-01-05T00:00:00Z",
      ),
    ).toEqual(["a 2027-01-04T03:30:00.000Z"]);
  });

  it("handles a half-hour clock change", () => {
    expect(
      between(
        [slot("a", 7, "02:15")],
        "Australia/Lord_Howe",
        "2027-10-02T00:00:00Z",
        "2027-10-03T00:00:00Z",
      ),
      // 02:30 local, the first minute after the gap.
    ).toEqual(["a 2027-10-02T15:30:00.000Z"]);
  });

  it("follows clock changes on other dates than Europe's", () => {
    const zone = "America/New_York";
    expect(
      between(
        [slot("a", 7, "02:30")],
        zone,
        "2027-03-14T00:00:00Z",
        "2027-03-15T00:00:00Z",
      ),
    ).toEqual(["a 2027-03-14T07:00:00.000Z"]);
    expect(
      between(
        [slot("a", 7, "01:30")],
        zone,
        "2027-11-07T00:00:00Z",
        "2027-11-08T00:00:00Z",
      ),
    ).toEqual(["a 2027-11-07T05:30:00.000Z"]);
  });

  it("gives an instant once, to the slot listed first", () => {
    // Both fall on 03:00, as 02:30 is skipped.
    const day = ["2027-03-28T00:00:00Z", "2027-03-29T00:00:00Z"] as const;
    const three = slot("three", 7, "03:00");
    const half = slot("half", 7, "02:30");
    expect(between([three, half], "Europe/Berlin", ...day)).toEqual([
      "three 2027-03-28T01:00:00.000Z",
    ]);
    expect(between([half, three], "Europe/Berlin", ...day)).toEqual([
      "half 2027-03-28T01:00:00.000Z",
    ]);
  });

  it("refuses an unknown time zone", () => {
    expect(() =>
      between([], "Mars/Olympus", "2027-01-01Z", "2027-01-02Z"),
    ).toThrow("Mars/Olympus");
  });
});

describe("nextFreeSlots", () => {
  const slots = [slot("a", 1, "09:00")];
  const from = new Date("2027-01-01T00:00:00Z");

  it("gives the next slots, up to the count asked for", () => {
    expect(listed(nextFreeSlots(slots, "UTC", [], from, 2))).toEqual([
      "a 2027-01-04T09:00:00.000Z",
      "a 2027-01-11T09:00:00.000Z",
    ]);
  });

  it("skips taken times, compared as instants", () => {
    const taken = [new Date("2027-01-04T10:00:00+01:00")];
    expect(listed(nextFreeSlots(slots, "UTC", taken, from, 1))).toEqual([
      "a 2027-01-11T09:00:00.000Z",
    ]);
  });

  it("looks at most 26 weeks ahead", () => {
    const times = nextFreeSlots(slots, "UTC", [], from, 100);
    expect(times).toHaveLength(26);
    expect(times.at(-1)?.at.toISOString()).toBe("2027-06-28T09:00:00.000Z");
  });
});

describe("slotAt", () => {
  const slots = [slot("sun", 7, "02:30"), slot("mon", 1, "09:00")];
  const at = (time: string) => slotAt(slots, "Europe/Berlin", new Date(time));

  it("knows the slot of a time, and that a time has none", () => {
    expect(at("2027-01-11T08:00:00.000Z")).toBe("mon");
    expect(at("2027-01-11T08:00:01.000Z")).toBeUndefined();
    expect(at("2027-01-11T09:00:00.000Z")).toBeUndefined();
  });

  it("finds a slot where the clocks have moved it to", () => {
    // 02:30 is skipped on that day, and the slot falls on 03:00.
    expect(at("2027-03-28T01:00:00.000Z")).toBe("sun");
  });
});

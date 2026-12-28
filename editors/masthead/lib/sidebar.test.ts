import { describe, expect, it } from "vitest";
import { SAMPLE_NOW } from "../dev/sample.js";
import { roomFor } from "../dev/testing.js";
import { comingUp, runSheet } from "./runsheet.js";
import {
  draftsOf,
  foldedAfter,
  foldedIn,
  nextPosts,
  runLook,
  runState,
  runTime,
  runTitle,
  shortCount,
} from "./sidebar.js";
import { DAY } from "./time.js";

const { room, posts, post } = roomFor("noor");
const items = comingUp(runSheet(posts, room), SAMPLE_NOW);
const item = (id: string) => {
  const found = items.find((one) => one.post.id === id);
  if (!found) throw new Error(`${id} isn't planned.`);
  return found;
};

describe("what goes out next", () => {
  it("is sure, open, or approved and in trouble", () => {
    expect(
      ["sewing", "battery", "tram"].map((id) => runLook(item(id))),
    ).toEqual(["sure", "open", "trouble"]);
  });

  it("says the same in words, and names the trouble", () => {
    expect(
      ["sewing", "battery", "tram"].map((id) => runState(item(id), room)),
    ).toEqual(["Approved", "Not approved", "LinkedIn needs a new sign-in"]);
  });

  it("names the day unless it is today", () => {
    expect(runTime(item("sewing"), SAMPLE_NOW, room)).toBe("10:00");
    expect(runTime(item("kettle"), SAMPLE_NOW, room)).toBe("Tomorrow, 12:00");
    expect(runTime(item("sewing"), SAMPLE_NOW - DAY, room)).toBe(
      "Tomorrow, 10:00",
    );
  });

  it("says where teasers go, and what they point to", () => {
    const sewing = item("sewing");
    const teaser = { ...sewing, kind: "teaser", channels: ["x"] } as const;
    const it = { ...teaser, channels: [...teaser.channels] };
    expect(runTitle(it, room)).toBe(
      "X: The sewing machine that outlived its factory",
    );
    expect(runState(it, room)).toBe("Teaser, approved");
  });
});

describe("the next five", () => {
  const teaser = (id: string, at: number) => {
    const key = `${id} ${at}`;
    return { ...item(id), key, at, kind: "teaser" as const };
  };

  it("have each post once, with its next time", () => {
    const [one, two] = [teaser("sewing", 1), teaser("sewing", 2)];
    const found = nextPosts([one, two, item("battery"), teaser("sewing", 3)]);
    expect(found).toEqual([one, item("battery")]);
  });

  it("aren't filled up by the teasers of one post", () => {
    const many = Array.from({ length: 6 }, (_, at) => teaser("sewing", at));
    const ids = nextPosts([...many, ...items]).map(({ post }) => post.id);
    expect(ids).toEqual(["sewing", "battery", "kettle", "tram", "cafe"]);
  });
});

describe("the person's drafts", () => {
  const mine = (
    id: string,
    status: "IDEA" | "DRAFT" | "CHANGES_REQUESTED" | "IN_REVIEW",
    updatedAt: string | null,
    author = "noor",
  ) => {
    const base = post("zip");
    return {
      ...base,
      id,
      state: {
        ...base.state,
        ...{ status, updatedAt },
        author: { ...base.state.author, id: author, name: author },
      },
    } as typeof base;
  };

  it("are theirs, with the last edited first", () => {
    const found = draftsOf(
      [
        mine("old", "DRAFT", "2027-01-02T10:00:00.000Z"),
        mine("new", "DRAFT", "2027-01-11T10:00:00.000Z"),
        mine("back", "CHANGES_REQUESTED", "2027-01-05T10:00:00.000Z"),
        mine("theirs", "DRAFT", "2027-01-12T10:00:00.000Z", "dario"),
      ],
      "noor",
    );
    expect(found.map(({ id }) => id)).toEqual(["new", "back", "old"]);
  });

  it("begin with those whose words aren't saved, as these are the newest", () => {
    const all = Array.from({ length: 10 }, (_, day) =>
      mine(`${day}`, "DRAFT", `2027-01-${10 + day}T10:00:00.000Z`),
    );
    const found = draftsOf(all, "noor", new Set(["1"]));
    expect(found.slice(0, 3).map(({ id }) => id)).toEqual(["1", "9", "8"]);
  });

  it("leave out ideas, and what somebody else has to read now", () => {
    const at = "2027-01-02T10:00:00.000Z";
    expect(
      draftsOf([mine("a", "IDEA", at), mine("b", "IN_REVIEW", at)], "noor"),
    ).toEqual([]);
  });
});

describe("folding", () => {
  it("turns one group and leaves the other", () => {
    const one = foldedAfter(foldedIn(null), "next");
    expect(one).toBe("next");
    expect(foldedAfter(foldedIn(one), "drafts")).toBe("drafts next");
    expect(foldedAfter(foldedIn("drafts next"), "next")).toBe("drafts");
  });

  it("knows nothing that isn't a group", () => {
    expect([...foldedIn("next <b> 1")]).toEqual(["next"]);
  });
});

it("a sign has room for two digits", () => {
  expect([5, 99, 100, 1200].map(shortCount)).toEqual(["5", "99", "99+", "99+"]);
});

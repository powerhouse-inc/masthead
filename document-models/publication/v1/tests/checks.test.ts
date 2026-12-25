import { describe, expect, it } from "vitest";
import {
  BlankName,
  BuiltInChannel,
  ChannelModuleFixed,
  InvalidBudget,
  InvalidDelay,
  InvalidSlug,
} from "../errors.js";
import {
  actions,
  apply,
  AT,
  expectRejected,
  setUp,
  setUpInput,
  utils,
} from "./helpers.js";

const empty = utils.createDocument();
const addX = actions.saveChannel({ id: "x1", moduleId: "x", name: "X" });
const preset = (delayMinutes: number, name = "P") =>
  actions.savePreset({
    id: "p1",
    name,
    destinations: [{ channelId: "blog", role: "MAIN", delayMinutes }],
  });
const badSlugs = [
  "",
  "The-Daily",
  "a--b",
  "-a",
  "a-",
  "a b",
  "a/b",
  "a".repeat(61),
];

describe("Publication v1 names", () => {
  it("stores every name trimmed", () => {
    const state = apply(
      actions.setUp({
        ...setUpInput,
        name: " The Daily ",
        owner: { id: "ada", name: " Ada " },
      }),
      actions.addMember({ id: "bo", name: " Bo ", role: "AUTHOR", at: AT }),
      actions.renameMember({ id: "ada", name: " Ada L. " }),
      preset(0, " P "),
      actions.saveChannel({ id: "x1", moduleId: "x", name: " X " }),
    ).state.global;
    expect(state.name).toBe("The Daily");
    expect(state.members.map((m) => m.name)).toStrictEqual(["Ada L.", "Bo"]);
    expect(state.presets[0]?.name).toBe("P");
    expect(state.channels[1]?.name).toBe("X");
    expect(
      setUp(actions.updateSettings({ name: " Weekly " })).state.global.name,
    ).toBe("Weekly");
    expect(
      apply(
        actions.setUp({ ...setUpInput, owner: { id: "ada", name: " Ada " } }),
      ).state.global.members[0]?.name,
    ).toBe("Ada");
  });

  it("refuses a blank publication name at set up", () => {
    expectRejected(
      empty,
      actions.setUp({ ...setUpInput, name: "  " }),
      BlankName,
    );
  });

  it("refuses a blank owner name at set up", () => {
    expectRejected(
      empty,
      actions.setUp({ ...setUpInput, owner: { id: "ada", name: "" } }),
      BlankName,
    );
  });

  it("refuses a blank publication name in an update", () => {
    expectRejected(
      setUp(),
      actions.updateSettings({ tagline: "News", name: " " }),
      BlankName,
    );
  });

  it("refuses a blank new member name", () => {
    expectRejected(
      setUp(),
      actions.addMember({ id: "bo", name: " ", role: "AUTHOR", at: AT }),
      BlankName,
    );
  });

  it("refuses to rename a member to a blank name", () => {
    expectRejected(
      setUp(),
      actions.renameMember({ id: "ada", name: "\t" }),
      BlankName,
    );
  });

  it("refuses a blank preset name", () => {
    expectRejected(setUp(), preset(0, " "), BlankName);
  });

  it("refuses a blank channel name", () => {
    expectRejected(
      setUp(),
      actions.saveChannel({ id: "x1", moduleId: "x", name: "" }),
      BlankName,
    );
  });
});

describe("Publication v1 slugs", () => {
  it("accepts a slug of 60 characters", () => {
    const slug = `a1-${"b".repeat(57)}`;
    expect(setUp(actions.updateSettings({ slug })).state.global.slug).toBe(
      slug,
    );
    expect(
      apply(actions.setUp({ ...setUpInput, slug })).state.global.slug,
    ).toBe(slug);
  });

  it("refuses a malformed slug at set up", () => {
    for (const slug of badSlugs) {
      expectRejected(
        empty,
        actions.setUp({ ...setUpInput, slug }),
        InvalidSlug,
      );
    }
  });

  it("refuses a malformed slug in an update", () => {
    for (const slug of badSlugs) {
      expectRejected(
        setUp(),
        actions.updateSettings({ name: "Weekly", slug }),
        InvalidSlug,
      );
    }
  });
});

describe("Publication v1 limits", () => {
  it("accepts a budget of 0", () => {
    const document = setUp(actions.setAiSettings({ monthlyBudgetUsd: 0 }));
    expect(document.state.global.monthlyBudgetUsd).toBe(0);
  });

  it("refuses a negative or endless budget", () => {
    expectRejected(
      setUp(),
      actions.setAiSettings({ textModel: "a/b", monthlyBudgetUsd: -0.01 }),
      InvalidBudget,
    );
    for (const monthlyBudgetUsd of [Infinity, Number.NaN]) {
      // The action creator already refuses what is not a finite number.
      expect(() => actions.setAiSettings({ monthlyBudgetUsd })).toThrow();
    }
  });

  it("accepts a delay of 0 and of 7 days", () => {
    for (const delay of [0, 10080]) {
      expect(
        setUp(preset(delay)).state.global.presets[0]?.destinations[0]
          ?.delayMinutes,
      ).toBe(delay);
    }
  });

  it("refuses a delay outside 0 to 10080 whole minutes", () => {
    for (const delay of [-1, 1.5, 10081]) {
      expectRejected(setUp(), preset(delay), InvalidDelay);
    }
  });
});

describe("Publication v1 the Blog channel", () => {
  it("refuses a second Blog channel", () => {
    expectRejected(
      setUp(),
      actions.saveChannel({ id: "blog2", moduleId: "blog", name: "Blog 2" }),
      BuiltInChannel,
    );
  });

  it("refuses to turn another channel into a Blog", () => {
    expectRejected(
      setUp(addX),
      actions.saveChannel({ id: "x1", moduleId: "blog", name: "X" }),
      ChannelModuleFixed,
    );
  });

  it("refuses another module under the id blog", () => {
    expectRejected(
      setUp(),
      actions.saveChannel({ id: "blog", moduleId: "x", name: "Blog" }),
      ChannelModuleFixed,
    );
  });

  it("can be renamed", () => {
    const document = setUp(
      actions.saveChannel({ id: "blog", moduleId: "blog", name: "Journal" }),
    );
    expect(document.state.global.channels[0]?.name).toBe("Journal");
  });

  it("refuses a change to its connection", () => {
    expectRejected(
      setUp(),
      actions.setChannelConnection({ id: "blog", state: "DISCONNECTED" }),
      BuiltInChannel,
    );
  });
});

import { describe, expect, it } from "vitest";
import { Post } from "../../../document-models/post/index.js";
import { modules as real } from "../../../integrations/registry.js";
import type { IntegrationModule } from "../../../integrations/types.js";
import { problems } from "../../../lib/compose.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { sampleNewsroom } from "../dev/sample.js";
import { applied, emptyPost } from "./memory-posts.js";
import { stateFor } from "./blank-post.js";
import {
  mainOffers,
  offers,
  rolesFor,
  settled,
  withDelay,
  withMain,
  withPlace,
  withRole,
  withoutPlace,
  type PlaceChoice,
} from "./picking.js";
import { notReady } from "./not-ready.js";
import {
  nameFor,
  presetIn,
  samePlaces,
  whyNoStart,
  whyUnusable,
} from "./presets.js";
import { aboutMain, aboutPlace, goesTo } from "./picking-words.js";
import { roomOf, type Room } from "./room.js";

const to = (
  channelId: string,
  role: PlaceChoice["role"],
  delayMinutes = 0,
): PlaceChoice => ({ channelId, role, delayMinutes });

const { room } = roomFor("noor");
const LINKED = [
  to("blog", "MAIN"),
  to("x", "TEASER", 30),
  to("discord", "TEASER", 120),
];

/** A room with a working channel for every module, and one that gives no link. */
function everything(change: Partial<IntegrationModule["content"]> = {}): Room {
  const ready = sampleNewsroom().snapshot();
  const { state } = ready.publication;
  const blog = real.find(({ id }) => id === "blog")!;
  const mute: IntegrationModule = {
    ...blog,
    id: "mute",
    name: "Mute",
    content: { ...blog.content, returnsLink: "never", ...change },
  };
  const all = [...real, mute];
  const channels = all.map(({ id, name }) => ({
    ...state.channels[0],
    id,
    moduleId: id,
    name,
    enabled: true,
    connectionState: "CONNECTED" as const,
  }));
  return roomOf({
    ...ready,
    modules: all,
    publication: { id: "p", state: { ...state, channels } },
  });
}
const full = everything();

/** What the rules of the documents and of sending have against a combination. */
function against(places: readonly PlaceChoice[], where: Room): string[] {
  const post = applied(
    Post.reducer,
    applied(
      Post.reducer,
      emptyPost().document,
      Post.actions.setUp({
        publicationId: "p",
        driveId: "d",
        title: "Title",
        status: "DRAFT",
        by: { id: "noor" },
        at: "2027-01-12T09:00:00.000Z",
      }),
    ),
    // Throws if the document refuses it.
    Post.actions.setDestinations({
      destinations: [...places],
      by: { id: "noor" },
      at: "2027-01-12T09:00:00.000Z",
    }),
  );
  const working = () => ({ enabled: true, connected: true });
  return problems(post.state.global, where.moduleOf, working)
    .map(({ code }) => code)
    .filter((code) =>
      ["channel-gone", "role-not-offered", "main-without-link"].includes(code),
    );
}

describe("adding a place", () => {
  it("makes a short place a teaser of the main one, half an hour later", () => {
    expect(withPlace([to("blog", "MAIN")], "x", room)).toEqual([
      to("blog", "MAIN"),
      to("x", "TEASER", 30),
    ]);
  });
  it("makes a place for whole posts a copy of the main one", () => {
    expect(withPlace([to("blog", "MAIN")], "ghost", full)).toEqual([
      to("blog", "MAIN"),
      to("ghost", "COPY"),
    ]);
  });
  it("lets a short place stand alone where there is no main one", () => {
    expect(withPlace([], "x", room)).toEqual([to("x", "POST")]);
  });
  it("makes the first place for whole posts the main one", () => {
    expect(withPlace([to("x", "POST")], "blog", room)).toEqual([
      to("blog", "MAIN"),
      to("x", "TEASER", 30),
    ]);
  });
  it("changes nothing if the place is there already or can't be used", () => {
    expect(withPlace(LINKED, "x", room)).toEqual(LINKED);
    // Only ever a copy, and there is nothing to copy.
    expect(withPlace([], "medium-import", full)).toEqual([]);
  });
});

describe("what is offered", () => {
  it("is what works and isn't chosen, as what it would become", () => {
    expect(offers(LINKED, room)).toEqual([
      { channelId: "substack", role: "COPY" },
      { channelId: "bluesky", role: "TEASER" },
      { channelId: "mastodon", role: "TEASER" },
    ]);
  });
  it("leaves the choice of a main place to the main place", () => {
    const ids = offers([], room).map(({ channelId }) => channelId);
    expect(ids).toEqual(["x", "bluesky", "mastodon", "discord"]);
    expect(mainOffers(LINKED, room).map(({ channelId }) => channelId)).toEqual([
      "blog",
      "substack",
    ]);
  });
  it("isn't a teaser if the main place never gives a link", () => {
    const places = [to("mute", "MAIN")];
    expect(offers(places, full)).toContainEqual({
      channelId: "x",
      role: "POST",
    });
    expect(rolesFor("x", places, full)).toEqual(["POST"]);
    // A canonical copy needs the link as well, and another one doesn't.
    expect(rolesFor("ghost", places, full)).toEqual(["MAIN"]);
    expect(rolesFor("substack", places, full)).toEqual(["MAIN", "COPY"]);
  });
  it("says of such a main place what it would mean", () => {
    const mute = mainOffers(LINKED, everything()).find(
      ({ channelId }) => channelId === "mute",
    );
    expect(mute?.but).toBe("Gives no link back, so nothing can point to it");
  });
  it("isn't a channel that is off, or needs a sign-in", () => {
    const off = withChannel(room, "x", { enabled: false });
    const ids = offers(LINKED.slice(0, 1), off).map((one) => one.channelId);
    expect(ids).not.toContain("x");
    expect(ids).not.toContain("linkedin");
  });
});

describe("another main place", () => {
  it("takes the teasers along", () => {
    const { places, notes } = withMain(LINKED, "substack", room);
    expect(places).toEqual([to("substack", "MAIN"), ...LINKED.slice(1)]);
    expect(notes).toEqual([]);
  });
  it("says which one it takes the place of", () => {
    expect(withMain(LINKED, "substack", room).notes).toEqual([]);
    const short = [to("webhook", "MAIN"), to("blog", "COPY")];
    // As a copy it would need a link that nobody gives.
    expect(withMain(short, "mute", full).notes).toEqual([
      "Blog is out, because a copy needs that link.",
    ]);
  });
  it("trades places with a copy", () => {
    const before = [to("blog", "MAIN"), to("ghost", "COPY", 60)];
    expect(withMain(before, "ghost", full).places).toEqual([
      to("ghost", "MAIN"),
      to("blog", "COPY", 60),
    ]);
  });
  it("lets teasers stand alone if there is none, and says so", () => {
    const { places, notes } = withMain(LINKED, null, room);
    expect(places).toEqual([to("x", "POST"), to("discord", "POST")]);
    expect(notes).toEqual(["X and Discord stand on their own now."]);
  });
  it("leaves out what can only follow one, and says so", () => {
    const before = [...LINKED, to("ghost", "COPY")];
    const { places, notes } = withMain(before, null, full);
    expect(places.map(({ channelId }) => channelId)).toEqual(["x", "discord"]);
    expect(notes).toEqual([
      "X and Discord stand on their own now.",
      "Ghost is out, because a copy needs a main place.",
    ]);
  });
  it("makes teasers of the posts that stood alone", () => {
    const { places } = withMain([to("x", "POST")], "blog", room);
    expect(places).toEqual([to("blog", "MAIN"), to("x", "TEASER", 30)]);
  });
  it("lets them stand alone if it never gives a link", () => {
    const { places, notes } = withMain(LINKED, "mute", full);
    expect(places).toEqual([
      to("mute", "MAIN"),
      to("x", "POST"),
      to("discord", "POST"),
    ]);
    expect(notes).toEqual([
      "X and Discord stand on their own now, because Mute gives no link back.",
    ]);
  });
});

describe("changing one place", () => {
  it("can make a teaser a post of its own, and back", () => {
    const alone = withRole(LINKED, "x", "POST", room).places;
    expect(alone[1]).toEqual(to("x", "POST"));
    expect(withRole(alone, "x", "TEASER", room).places[1]).toEqual(
      to("x", "TEASER", 30),
    );
  });
  it("refuses a role that can't work", () => {
    expect(withRole(LINKED, "x", "MAIN", room).places).toEqual(LINKED);
    const alone = [to("x", "POST")];
    expect(withRole(alone, "x", "TEASER", room).places).toEqual(alone);
  });
  it("says what a new main place does to the others", () => {
    const before = [...LINKED, to("mute", "COPY")];
    expect(withRole(before, "mute", "MAIN", full).notes).toEqual([
      "X and Discord stand on their own now, because Mute gives no link back.",
      "Blog isn’t in it any more.",
    ]);
  });
  it("sets how much later it follows", () => {
    expect(withDelay(LINKED, "x", 60)[1]).toEqual(to("x", "TEASER", 60));
  });
  it("takes one out", () => {
    expect(withoutPlace(LINKED, "x", room).places).toEqual([
      LINKED[0],
      LINKED[2],
    ]);
    // Without the main place there is nothing to point to.
    expect(withoutPlace(LINKED, "blog", room).places[0].role).toBe("POST");
  });
});

describe("a saved combination", () => {
  it("is taken as it is while it works", () => {
    for (const { destinations } of room.publication.presets) {
      expect(settled(destinations, room)).toEqual({
        places: destinations,
        notes: [],
      });
    }
  });
  it("loses channels that are gone, and roles that aren't offered", () => {
    const { places, notes } = settled(
      [to("blog", "MAIN"), to("gone", "TEASER"), to("x", "COPY")],
      room,
    );
    expect(places).toEqual([to("blog", "MAIN"), to("x", "TEASER", 30)]);
    expect(notes).toEqual(["One of its places is gone."]);
  });
  it("is found again, whatever the order of its places", () => {
    const [blog, ...rest] = room.publication.presets[0].destinations;
    expect(presetIn([...rest.toReversed(), blog], room)?.id).toBe("blog-post");
    expect(presetIn(LINKED, room)).toBeNull();
    expect(samePlaces(LINKED, withDelay(LINKED, "x", 15))).toBe(false);
  });
  it("gets a name that says where it goes", () => {
    expect(nameFor(LINKED, room)).toBe("Blog, teasers on X and Discord");
    expect(nameFor([to("x", "POST"), to("bluesky", "POST")], room)).toBe(
      "X and Bluesky",
    );
    expect(nameFor([to("blog", "MAIN"), to("ghost", "COPY")], full)).toBe(
      "Blog, copy on Ghost",
    );
  });
});

describe("a combination that nobody can get now", () => {
  const off = withChannel(room, "blog", { enabled: false });
  it("can't be started, and says why", () => {
    expect(whyNoStart(LINKED, room)).toBeNull();
    expect(whyNoStart(LINKED, off)).toBe(
      "Blog gets nothing until it is switched on. Choose another main place first.",
    );
    expect(whyNoStart([], room)).toBe("Choose at least one place first.");
    const alone = [to("linkedin", "POST")];
    expect(whyNoStart(alone, room)).toBe(
      "None of these places can get it now. Choose another one first.",
    );
  });
  it("is the one whose card can't be chosen", () => {
    for (const where of [room, off]) {
      for (const { destinations } of room.publication.presets) {
        expect(whyNoStart(destinations, where) === null).toBe(
          whyUnusable(destinations, where) === null,
        );
      }
    }
  });
  it("can be started with a teaser that can't get it yet", () => {
    const places = [LINKED[0], to("linkedin", "TEASER", 30)];
    expect(whyNoStart(places, room)).toBeNull();
  });
});

describe("what it says of a place", () => {
  it("is what one has to know before writing", () => {
    expect(aboutPlace(LINKED[1], room)).toBe(
      "Up to 280 characters, with the link",
    );
    expect(aboutPlace(to("x", "POST"), room)).toBe("Up to 280 characters");
    // An account can have a limit of its own.
    const longer = withChannel(room, "x", {
      settings: [{ key: "longPosts", value: "yes" }],
    });
    expect(aboutPlace(LINKED[1], longer)).toBe(
      "Up to 25,000 characters, with the link",
    );
    expect(aboutPlace(to("ghost", "COPY"), full)).toBe(
      "The full post again, names the main one as the original",
    );
    expect(aboutPlace(to("mailchimp", "COPY"), full)).toContain(
      "an email that can’t be taken back",
    );
  });
  it("tells of the person who has to paste it", () => {
    expect(aboutMain("substack", LINKED.length > 1, room)).toBe(
      "Someone pastes it there at its slot. Teasers go once the link is back.",
    );
    expect(aboutMain("substack", false, room)).toBe(
      "Someone pastes it there at its slot.",
    );
  });
});

describe("where it goes, as a sentence", () => {
  const at = Date.parse("2027-01-13T12:00:00.000Z");
  it("names each time", () => {
    expect(goesTo(LINKED, at, room)).toBe(
      "Would go out at 12:00 on the blog. X would follow at 12:30 and Discord at 14:00.",
    );
  });
  it("doesn't say that something goes where it can't", () => {
    const places = [...LINKED.slice(0, 2), to("linkedin", "TEASER", 30)];
    expect(goesTo(places, at, room)).toBe(
      "Would go out at 12:00 on the blog. X would follow at 12:30. LinkedIn gets nothing until somebody signs in there again.",
    );
    const off = withChannel(room, "blog", { enabled: false });
    expect(goesTo(LINKED, at, off)).toBe(
      "Blog gets nothing until it is switched on. X and Discord wait for the link from the blog.",
    );
  });
});

describe("what isn't ready", () => {
  it("says why, and what else Masthead knows", () => {
    const { modules } = sampleNewsroom().snapshot();
    const { stuck, more } = notReady([], room, modules);
    expect(stuck).toEqual([
      {
        channelId: "linkedin",
        moduleId: "linkedin",
        name: "LinkedIn",
        why: "Needs a new sign-in",
        toDo: "Sign in",
      },
    ]);
    const off = withChannel(room, "x", { enabled: false });
    expect(notReady([], off, modules).stuck[0]).toMatchObject({
      why: "Switched off",
      toDo: "Switch it on",
    });
    expect(notReady([to("x", "POST")], off, modules).stuck).toEqual(stuck);
    expect(more.map(({ id }) => id)).toContain("telegram");
    expect(more.map(({ id }) => id)).not.toContain("x");
  });
});

describe("whatever somebody presses", () => {
  /** The same numbers for the same seed. */
  function dice(seed: number) {
    let state = seed;
    return (below: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((state / 2_147_483_648) * below);
    };
  }
  it("ends in a combination that works", () => {
    const ids = full.publication.channels.map(({ id }) => id);
    let most = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const roll = dice(seed);
      const any = () => ids[roll(ids.length)];
      let places: PlaceChoice[] = [];
      for (let step = 0; step < 20; step++) {
        const presses = [
          () => withPlace(places, any(), full),
          () => {
            const offered = offers(places, full);
            const offer = offered.at(roll(offered.length));
            return offer
              ? withPlace(places, offer.channelId, full)
              : [...places];
          },
          () => withMain(places, any(), full).places,
          () => withoutPlace(places, any(), full).places,
          () => {
            const role = (["MAIN", "TEASER", "COPY", "POST"] as const)[roll(4)];
            return withRole(places, any(), role, full).places;
          },
        ];
        // Now and then without a main place.
        places =
          roll(12) === 0
            ? withMain(places, null, full).places
            : presses[roll(presses.length)]();
        expect(against(places, full), `seed ${seed}`).toEqual([]);
        expect(settled(places, full).places).toEqual(places);
        for (const { channelId, role } of places) {
          expect(rolesFor(channelId, places, full)).toContain(role);
        }
        most = Math.max(most, places.length);
      }
    }
    expect(most).toBeGreaterThan(5);
  });
  it("offers a role only if it works, and every role that does", () => {
    const roles = ["MAIN", "TEASER", "COPY", "POST"] as const;
    for (const main of [null, "blog", "webhook", "mute"]) {
      const start = main === null ? [] : [to(main, "MAIN")];
      for (const { id } of full.publication.channels) {
        if (id === main) continue;
        for (const role of roles) {
          // Another main place takes the place of this one.
          const beside = role === "MAIN" ? [] : start;
          let works = true;
          try {
            works = against([...beside, to(id, role)], full).length === 0;
          } catch {
            works = false;
          }
          expect(
            rolesFor(id, start, full).includes(role),
            `${id} ${role}`,
          ).toBe(works);
        }
      }
    }
  });
});

it("reads places as a draft would have them", () => {
  const state = stateFor(LINKED);
  expect(state.status).toBe("DRAFT");
  expect(state.destinations.map(({ text }) => text)).toEqual([
    null,
    null,
    null,
  ]);
});

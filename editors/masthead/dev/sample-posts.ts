/** The sample's posts, on Tuesday 12 January 2027 in the morning. */
import type { ReviewRules } from "../../../document-models/post/approval.js";
import type { ModuleOf } from "../../../lib/deliveries.js";
import type { PostStep, StoredPost } from "../lib/memory-posts.js";
import { buildPost, goesTo, steps } from "./build-post.js";
import { jan, plannedPosts, signedOff, written } from "./sample-planned.js";
import * as texts from "./sample-texts.js";

const { main, teaser, alone } = goesTo;
const { approved, delivered, missed, slot, started, submitted } = steps;

export function samplePosts(
  rules: ReviewRules,
  moduleOf: ModuleOf,
): StoredPost[] {
  return [
    ...plannedPosts(rules),
    ...onTheirWay(rules, moduleOf),
    ...withoutSlot(rules),
    ...ideas(),
    ...past(rules, moduleOf),
  ];
}

const onTheirWay = (rules: ReviewRules, moduleOf: ModuleOf) => [
  buildPost(
    {
      id: "letter41",
      title: "Letter 41: the drawer of unknown keys",
      slug: "letter-41",
      author: "noor",
      at: written,
      body: texts.KEYS,
      tags: ["letter"],
      image: "Three keys of different shapes",
      destinations: [
        main("substack"),
        teaser(
          "x",
          15,
          "Sixty-one keys, and not one of them fits a lock we own.\n\nThen a man came in with his grandmother’s cash box.\n\n{link}",
        ),
        teaser(
          "discord",
          120,
          "Every workshop has the drawer. This is ours: sixty-one keys, no locks.\n\nThe nineteenth one opened something. The story is in this week’s letter: {link}",
        ),
      ],
    },
    slot(jan(11, "18:00"), "noor", jan(8, "12:00"), "1-18:00"),
    ...signedOff("noor", "dario", 9, rules),
    started(jan(11, "18:00"), rules, moduleOf),
    delivered("substack", "NEEDS_ACTION", jan(11, "18:00")),
  ),
  buildPost(
    {
      id: "glue",
      title: "Three glues, one broken mug",
      slug: "three-glues",
      author: "dario",
      at: written,
      body: texts.GLUE,
      tags: ["glue"],
      image: "A mug with its handle broken off",
      destinations: [
        main("blog"),
        teaser(
          "x",
          0,
          "We broke the same mug three times and glued it three ways. One of them held boiling water for a month.\n\n{link}",
        ),
        teaser(
          "bluesky",
          0,
          "Epoxy, superglue, wood glue. One mug, broken three times.\n\n{link}",
        ),
      ],
    },
    ...signedOff("dario", "noor", 11, rules),
    slot(jan(12, "08:52"), "noor", jan(12, "08:51")),
    started(jan(12, "08:52"), rules, moduleOf),
    delivered("blog", "SENT", jan(12, "08:52"), {
      url: "https://putright.example/three-glues",
    }),
    delivered("x", "SENT", jan(12, "08:52"), {
      url: "https://x.example/three-glues",
    }),
    delivered("bluesky", "UNCLEAR", jan(12, "08:52"), {
      error:
        "The connection dropped while the post was being sent. Look at Bluesky, then say what you see.",
    }),
  ),
];

const withoutSlot = (rules: ReviewRules) => [
  buildPost(
    {
      id: "solder",
      title: "Is this worth soldering? Three questions to ask first",
      slug: "worth-soldering",
      author: "wren",
      at: written,
      body: texts.SOLDER,
      tags: ["electronics"],
      image: "A circuit board with one red joint",
      destinations: [
        main("blog"),
        teaser(
          "x",
          30,
          "Before you warm up the iron: can you see the fault, is the part still sold, and will the joint move?\n\n{link}",
        ),
        teaser(
          "mastodon",
          30,
          "Three questions that decide whether something is worth soldering. {link} #repair #electronics",
        ),
      ],
    },
    slot(jan(8, "16:00"), "noor", jan(6, "12:00"), "5-16:00"),
    submitted("wren", jan(8, "10:00")),
    missed(jan(8, "16:00")),
    approved("dario", jan(8, "16:38"), rules),
    steps.comment(
      "dario",
      jan(8, "16:38"),
      "Sorry, I was on a train. Approved now.",
    ),
  ),
  buildPost(
    {
      id: "bulb",
      title: "Darning, explained with a light bulb",
      slug: "darning",
      author: "wren",
      at: written,
      body: texts.BULB,
      tags: ["sewing", "clothes"],
      image: "A sock pulled over a light bulb",
      destinations: [
        main("blog"),
        teaser(
          "x",
          30,
          "An old light bulb is the best darning tool in the house.\n\n{link}",
        ),
        teaser(
          "discord",
          120,
          "Push a light bulb into the sock. Weave over one, under one. Do not pull.\n\n{link}",
        ),
      ],
    },
    ...signedOff("wren", "noor", 9, rules),
  ),
];

const idea = (
  id: string,
  author: string,
  title: string,
  brief: string,
  destinations: string[],
  ...rest: PostStep[]
) =>
  buildPost(
    {
      id,
      title,
      author,
      at: written,
      brief,
      status: "IDEA",
      destinations: destinations.map((channelId, index) =>
        destinations.length === 3 && destinations[0] === "x"
          ? alone(channelId)
          : index === 0
            ? main(channelId)
            : teaser(channelId, 30),
      ),
    },
    ...rest,
  );

const ideas = () => [
  idea(
    "piano",
    "mika",
    "The piano tuner of three islands",
    "She travels by ferry with her tools. Ask what salt air does to strings.",
    ["blog", "x", "bluesky"],
    slot(jan(21, "10:00"), "noor", jan(8, "12:00"), "4-10:00"),
  ),
  idea(
    "chain",
    "wren",
    "Measure a bike chain with a ruler",
    "Twelve links are twelve inches when new. Show when to replace.",
    ["x", "bluesky", "mastodon"],
  ),
  idea(
    "tractor",
    "dario",
    "Who owns the software in a tractor?",
    "Talk to two farmers and one dealer.",
    ["blog", "linkedin", "x"],
    slot(jan(20, "12:00"), "noor", jan(8, "12:00"), "3-12:00"),
  ),
  idea(
    "letter42",
    "noor",
    "Letter 42: what we got wrong this month",
    "Three corrections, told as stories.",
    ["substack", "x"],
    slot(jan(25, "18:00"), "noor", jan(8, "12:00"), "1-18:00"),
  ),
];

const past = (rules: ReviewRules, moduleOf: ModuleOf) => {
  const early = "2026-12-14T09:00:00.000Z";
  const reviewed = (author: string, reviewer: string) => [
    submitted(author, "2026-12-15T09:00:00.000Z"),
    approved(reviewer, "2026-12-15T10:00:00.000Z", rules),
  ];
  return [
    buildPost(
      {
        id: "hinge",
        title: "A hinge is a small machine",
        slug: "hinge",
        author: "mika",
        at: early,
        body: texts.HINGE,
        tags: ["doors"],
        image: "An open hinge with six screws",
        destinations: [
          main("blog"),
          teaser(
            "x",
            30,
            "One job, three parts, five ways to go wrong.\n\n{link}",
          ),
        ],
      },
      ...reviewed("mika", "noor"),
      slot(jan(7, "10:00"), "noor", jan(5, "10:00"), "4-10:00"),
      started(jan(7, "10:00"), rules, moduleOf),
      delivered("blog", "SENT", jan(7, "10:00"), {
        url: "https://putright.example/hinge",
      }),
      delivered("x", "SENT", jan(7, "10:30"), {
        url: "https://x.example/hinge",
      }),
    ),
    buildPost(
      {
        id: "holiday",
        title: "Closed over the holidays",
        slug: "closed",
        author: "noor",
        at: early,
        body: "We are back on 4 January.",
        destinations: [main("blog")],
      },
      ...reviewed("noor", "dario"),
      slot("2026-12-22T12:00:00.000Z", "noor", "2026-12-16T10:00:00.000Z"),
      started("2026-12-22T12:00:00.000Z", rules, moduleOf),
      delivered("blog", "SENT", "2026-12-22T12:00:00.000Z", {
        url: "https://putright.example/closed",
      }),
      steps.archived("noor", jan(4, "09:00")),
    ),
  ];
};

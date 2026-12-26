/** The sample's posts that have a slot in the coming days. */
import type { ReviewRules } from "../../../document-models/post/approval.js";
import type { PostStep } from "../lib/memory-posts.js";
import { buildPost, goesTo, steps } from "./build-post.js";
import * as texts from "./sample-texts.js";

/** A time in January 2027, when Lisbon's clocks show UTC. */
export const jan = (day: number, clock: string) =>
  `2027-01-${String(day).padStart(2, "0")}T${clock}:00.000Z`;

const { main, teaser, alone } = goesTo;
const { approved, edited, slot, submitted } = steps;

/** Submitted by its writer, and approved an hour later. */
export const signedOff = (
  author: string,
  reviewer: string,
  day: number,
  rules: ReviewRules,
): PostStep[] => [
  submitted(author, jan(day, "14:00")),
  approved(reviewer, jan(day, "15:00"), rules),
];

/** Written the week before, on the 5th. */
export const written = jan(5, "09:00");

export const plannedPosts = (rules: ReviewRules) => [
  buildPost(
    {
      id: "sewing",
      title: "The sewing machine that outlived its factory",
      slug: "sewing-machine",
      author: "mika",
      at: written,
      body: texts.SEWING,
      tags: ["sewing", "parts"],
      image: "A black sewing machine with a red spool of thread",
      destinations: [
        main("blog"),
        teaser(
          "x",
          30,
          "The factory closed in 1986. The machines keep coming in.\n\nWhat breaks first is a spring thinner than a paperclip, so we started winding our own.\n\n{link}",
        ),
        teaser(
          "bluesky",
          30,
          "We found a repair card from 1961 inside a sewing machine. It says: oiled, new belt, do not let Henrik touch it.\n\nThe rest of the story: {link}",
        ),
        teaser(
          "discord",
          120,
          "Eleven sewing machines came in this week. Nine are older than the person pushing the hand truck.\n\nMost of them need one small spring. We show how we wind it, and what to check before you give up on yours: {link}",
        ),
      ],
    },
    edited("noor", jan(8, "11:00"), {
      excerpt: "The parts are gone, so we wind our own springs.",
    }),
    slot(jan(12, "10:00"), "dario", jan(8, "12:00"), "2-10:00"),
    submitted("mika", jan(11, "13:00")),
    approved("dario", jan(11, "15:20"), rules),
    steps.comment(
      "dario",
      jan(11, "15:20"),
      "The Henrik card is the best line we have run all year. Approved.",
    ),
  ),
  buildPost(
    {
      id: "battery",
      title: "How to tell a dead battery from a dead charger",
      author: "wren",
      at: written,
      tags: ["phones"],
      image: "A battery next to a plug",
      destinations: [
        alone(
          "x",
          "Phone won’t charge? Before you buy a battery:\n\n1. Try another cable.\n2. Try another plug.\n3. Look into the port with a torch. It is often just lint.\n\nStill dead? Then it’s the battery.",
        ),
        alone(
          "bluesky",
          "Three free checks before you pay for a new phone battery: another cable, another plug, and a look into the port with a torch.\n\nHalf the “dead” phones on our table had a port full of pocket lint.",
        ),
        alone(
          "mastodon",
          "Before you replace a phone battery, rule out the cheap things.\n\nAnother cable. Another plug. Then shine a torch into the port and lift out the lint with a wooden toothpick, phone switched off.\n\nIf it still won’t charge after that, the battery is a fair guess.\n\n#repair #phones",
        ),
      ],
    },
    slot(jan(12, "16:00"), "noor", jan(8, "12:00"), "2-16:00"),
    submitted("wren", jan(11, "17:30")),
  ),
  buildPost(
    {
      id: "kettle",
      title: "Why your kettle has no screws",
      slug: "kettle-no-screws",
      author: "dario",
      at: written,
      body: texts.KETTLE,
      tags: ["kitchen", "design"],
      image: "A kettle seen from the side, steam rising",
      destinations: [
        main("blog"),
        teaser(
          "x",
          30,
          "Turn your kettle over and look for a screw.\n\nWe asked the makers why there isn’t one. Some answered.\n\n{link}",
        ),
        teaser(
          "mastodon",
          30,
          "The part that fails in most kettles costs less than a coffee. Getting to it is the problem: the base is glued shut.\n\nWe asked the makers why. {link}\n\n#repair #kitchen",
        ),
        teaser(
          "discord",
          120,
          "No screws, no drawing, no way in.\n\nWe asked kettle makers why the base is closed, and found the one part you can still replace yourself: {link}",
        ),
      ],
    },
    slot(jan(13, "12:00"), "noor", jan(8, "12:00"), "3-12:00"),
    ...signedOff("dario", "noor", 11, rules),
    edited("noor", jan(12, "08:35"), { body: texts.KETTLE_CHANGED }),
    steps.comment(
      "noor",
      jan(12, "08:40"),
      "A third maker called back this morning, so I changed the count in the second paragraph.",
    ),
  ),
  buildPost(
    {
      id: "tram",
      title: "A week in the tram depot, on the night shift",
      slug: "tram-depot",
      author: "mika",
      at: written,
      body: texts.TRAM,
      tags: ["transport", "night"],
      image: "A tram in a depot at night",
      destinations: [
        main("blog"),
        teaser(
          "linkedin",
          60,
          "Nine people, forty trams, six minutes each.\n\nWe spent a week on the night shift of a tram depot to see what planned maintenance looks like when it works. The most useful tool was a notebook in the cab.\n\n{link}",
        ),
        teaser(
          "x",
          30,
          "“Door four closes like it is offended.”\n\nFrom a driver’s notebook. We spent a week on the night shift of a tram depot.\n\n{link}",
        ),
      ],
    },
    slot(jan(14, "10:00"), "dario", jan(8, "12:00"), "4-10:00"),
    ...signedOff("mika", "dario", 11, rules),
  ),
  buildPost(
    {
      id: "cafe",
      title: "What a repair café costs to run",
      slug: "repair-cafe-costs",
      author: "noor",
      at: written,
      body: texts.CAFE,
      tags: ["workshop"],
      image: "A table with a lamp and tools",
      destinations: [
        main("blog"),
        teaser(
          "x",
          30,
          "One Saturday a month, one room, no wages. This is what a repair café costs, line by line.\n\n{link}",
        ),
      ],
    },
    slot(jan(15, "16:00"), "noor", jan(8, "12:00"), "5-16:00"),
    submitted("noor", jan(11, "12:00")),
    steps.sentBack(
      "dario",
      jan(11, "17:05"),
      rules,
      "The rent figure is from the old lease. Please ask for the new one, or cut the paragraph.",
    ),
  ),
  buildPost(
    {
      id: "zip",
      title: "Zips: fix the slider, not the jacket",
      slug: "zips",
      author: "mika",
      at: written,
      body: texts.ZIP,
      tags: ["clothes"],
      brief:
        "Zips. Why the slider fails before the teeth, how to check, how to squeeze it back with pliers.",
      destinations: [
        main("substack"),
        teaser(
          "x",
          15,
          "Your jacket is not broken. The slider is worn, and pliers fix it.\n\n{link}",
        ),
      ],
    },
    slot(jan(18, "18:00"), "noor", jan(8, "12:00"), "1-18:00"),
  ),
  buildPost(
    {
      id: "radio",
      title: "The radio shop with no internet",
      slug: "radio-shop",
      author: "wren",
      at: written,
      body: texts.RADIO,
      tags: ["radio", "people"],
      brief:
        "Portrait of the last radio repair shop in town. Why people queue, what happens to the filing cabinet, who takes over.",
      destinations: [main("blog"), teaser("x", 30), teaser("discord", 120)],
    },
    slot(jan(19, "10:00"), "noor", jan(8, "12:00"), "2-10:00"),
  ),
];

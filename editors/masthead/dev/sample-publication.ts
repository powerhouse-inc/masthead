/** The sample publication. It, its people and its posts are invented. */
import type { Action } from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import { applied, type PublicationDocument } from "../lib/memory-posts.js";

const { actions, reducer, utils } = Publication;

const FOUNDED = "2026-09-01T08:00:00.000Z";

export const PEOPLE = {
  noor: { name: "Noor Halvorsen", role: "ADMIN" },
  dario: { name: "Dario Okonjo", role: "EDITOR" },
  mika: { name: "Mika Santoro", role: "AUTHOR" },
  wren: { name: "Wren Tisdale", role: "AUTHOR" },
} as const;

/** The same one after a reload, for what the browser keeps about it. */
function blank(): PublicationDocument {
  const document = utils.createDocument();
  document.header.id = "putright";
  return document;
}

const founded = (...more: Action[]): PublicationDocument =>
  [
    actions.setUp({
      driveId: "drive",
      name: "Put Right",
      slug: "putright",
      timezone: "Europe/Lisbon",
      language: "en",
      owner: { id: "noor", name: PEOPLE.noor.name },
      at: FOUNDED,
    }),
    ...more,
  ].reduce((document, action) => applied(reducer, document, action), blank());

/** The channel, connected. Its id is that of its module. */
const channel = (
  id: string,
  name: string,
  accountLabel: string,
  address?: string,
): Action[] => [
  actions.saveChannel({
    id,
    moduleId: id,
    name,
    settings: address ? [{ key: "address", value: address }] : [],
  }),
  actions.setChannelConnection({ id, state: "CONNECTED", accountLabel }),
];

const to = (
  channelId: string,
  role: "MAIN" | "TEASER" | "POST",
  delayMinutes = 0,
) => ({ channelId, role, delayMinutes });

const presets = [
  {
    id: "blog-post",
    name: "Blog, teasers everywhere",
    destinations: [
      to("blog", "MAIN"),
      to("x", "TEASER", 30),
      to("bluesky", "TEASER", 30),
      to("discord", "TEASER", 120),
    ],
  },
  {
    id: "letter",
    name: "Substack letter",
    destinations: [
      to("substack", "MAIN"),
      to("x", "TEASER", 15),
      to("discord", "TEASER", 120),
    ],
  },
  {
    id: "short",
    name: "Social only",
    destinations: [
      to("x", "POST"),
      to("bluesky", "POST"),
      to("mastodon", "POST"),
    ],
  },
  { id: "blog-only", name: "Blog only", destinations: [to("blog", "MAIN")] },
];

const slot = (weekday: number, time: string, label: string, presetId: string) =>
  actions.saveSlot({
    id: `${weekday}-${time}`,
    weekday,
    time,
    label,
    presetId,
  });

/** With members, channels, presets and slots. */
export const fullPublication = () =>
  founded(
    ...(["dario", "mika", "wren"] as const).map((id) =>
      actions.addMember({ id, ...PEOPLE[id], at: FOUNDED }),
    ),
    ...channel(
      "substack",
      "Substack",
      "letters.putright.example",
      "https://letters.putright.example",
    ),
    ...channel("x", "X", "@putright"),
    ...channel("bluesky", "Bluesky", "@putright.example"),
    ...channel("mastodon", "Mastodon", "@putright@social.example"),
    ...channel("discord", "Discord", "#new-on-the-site"),
    ...channel("linkedin", "LinkedIn", "Noor Halvorsen"),
    actions.setChannelConnection({ id: "linkedin", state: "NEEDS_RECONNECT" }),
    ...presets.map((preset) => actions.savePreset(preset)),
    slot(1, "18:00", "Monday letter", "letter"),
    slot(2, "10:00", "Long read", "blog-post"),
    slot(2, "16:00", "Quick fix", "short"),
    slot(3, "12:00", "Midweek read", "blog-post"),
    slot(4, "10:00", "Workshop notes", "blog-post"),
    slot(5, "16:00", "Quick fix", "short"),
    slot(7, "10:00", "Ask the workshop", "short"),
  );

/** As it is right after somebody has set it up. */
export const newPublication = () => founded();

/** What the pretended AI finds. */
export const IDEAS = [
  [
    {
      title: "What the lint in your pockets does to a phone",
      brief:
        "The socket at the bottom fills up, and the cable falls out. How to clean it with a wooden pick, what not to use, and how to tell a dirty socket from a broken one. Ask the workshop how many of its phones only needed that.",
    },
    {
      title: "One drawer, forty batteries: which ones still work?",
      brief:
        "A short test for a whole drawer: drop them, measure them, sort them. Say what the drop test can’t tell, and where the empty ones go.",
    },
    {
      title: "A chair, a clamp and a night’s sleep",
      brief:
        "A loose chair leg needs glue, pressure and patience, and most people skip the last. Step by step for one evening, with what to do if there is old glue in the joint.",
    },
  ],
  [
    {
      title: "The button box: how to match a lost button",
      brief:
        "Size, holes and thread before color. How to find a button that nobody will notice, and why to move a hidden one to the front instead.",
    },
    {
      title: "Why a wobbly table is never the table’s fault",
      brief:
        "It is mostly the floor. How to find out with a sheet of paper, and three ways to put it right that aren’t a beer mat.",
    },
    {
      title: "Ask the workshop: can you wash a lampshade?",
      brief:
        "A reader has asked. Fabric, paper and glass each need another answer. Find out from the workshop what goes wrong most often.",
    },
  ],
];

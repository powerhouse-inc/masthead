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

/** The same after a reload, as what the device keeps is per publication. */
function emptyPublication(): PublicationDocument {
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
  ].reduce(
    (document, action) => applied(reducer, document, action),
    emptyPublication(),
  );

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
    "What the lint in your pockets does to a phone",
    "One drawer, forty batteries: which ones still work?",
    "A chair, a clamp and a night’s sleep",
  ],
  [
    "The button box: how to match a lost button",
    "Why a wobbly table is never the table’s fault",
    "Ask the workshop: can you wash a lampshade?",
  ],
];

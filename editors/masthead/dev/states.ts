/** The newsrooms that the dev page can show, by their names in its address. */
import type { Newsroom, Snapshot } from "../lib/newsroom.js";
import { emptyNewsroom, sampleNewsroom, type Person } from "./sample.js";

/** So long the pretended server takes, to see what the app does meanwhile. */
const DELAY = 250;

const ADDRESS = "0x71c7656ec7ab88b098defb751b7401b5f6d8976f";

const always = (snapshot: Snapshot): Newsroom => ({
  snapshot: () => snapshot,
  subscribe: () => () => undefined,
});

const again = () => window.location.reload();

const states = {
  loading: () => always({ status: "loading" }),
  "signed-out": () => always({ status: "signed-out", signIn: again }),
  "not-ready": () =>
    always({
      status: "not-ready",
      missing: [
        "Set AUTH_ENABLED=true and DOCUMENT_PERMISSIONS_ENABLED=true on the Switchboard.",
        "Set REACTOR_AUTH_ENFORCEMENT=true on the Switchboard.",
        "Sign the Switchboard in with ph login.",
      ],
      retry: again,
    }),
  "no-publication": () =>
    always({
      status: "no-publication",
      reason: null,
      createPublication: async () => {
        await new Promise((resolve) => setTimeout(resolve, 900));
        const address = "https://switchboard.example/d/new-publication";
        return { ok: true, value: { driveId: "new-publication", address } };
      },
    }),
  "may-not-create": () =>
    always({
      status: "no-publication",
      reason:
        "Only this server’s admins, and people they name, can create a publication. Ask noor@putright.example, and give them your address.",
      createPublication: null,
    }),
  "not-a-member": () =>
    always({
      status: "not-a-member",
      reason:
        "This drive holds the publication Put Right. Ask one of its admins to add you.",
      address: ADDRESS,
    }),
  "drive-open": () =>
    always({
      status: "drive-open",
      reason:
        "Somebody has opened this publication’s drive to everybody, so Masthead has stopped. An admin of this server can close it.",
      protect: null,
    }),
  failed: () =>
    always({
      status: "failed",
      message: "The Switchboard doesn’t answer. Check your connection.",
      retry: again,
    }),
} satisfies Record<string, () => Newsroom>;

export type State = keyof typeof states | "sample" | "empty";
export const STATES = [
  "sample",
  "empty",
  ...Object.keys(states),
] as readonly State[];

export const newsroomFor = (state: State, me: Person) =>
  state === "sample"
    ? sampleNewsroom({ me, delay: DELAY })
    : state === "empty"
      ? emptyNewsroom(DELAY)
      : states[state]();

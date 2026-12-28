/** The types refuse whoever has no proof, and `pnpm tsc` checks that they do. */
import type { Change, Row } from "./ledger.js";
import {
  createLine,
  neverHanded,
  noted,
  proofOf,
  saidByEngine,
  standingOf,
} from "./proof.js";
import { record } from "./step.js";

const row = (rest: Partial<Row>) =>
  ({
    state: "ready",
    unsure: false,
    result: null,
    word_at: null,
    ...rest,
  }) as Row;
const known = (kind: string, rest: Partial<Row> = {}) =>
  row({
    state: "known",
    result: JSON.stringify({ kind, reason: "" }),
    ...rest,
  });

it.each<[string, Row, boolean]>([
  ["ready", row({}), true],
  ["claimed", row({ state: "claimed" }), true],
  ["stopped", known("stopped"), true],
  ["not sent", known("not-sent"), true],
  ["refused", known("refused"), true],
  ["handed over", row({ state: "handed" }), false],
  ["unclear", known("unclear"), false],
  ["sent", known("sent"), false],
  ["out since an earlier round", known("earlier"), false],
  ["known, without a result", row({ state: "known" }), false],
  ["ready for a repeat", row({ unsure: true }), false],
  ["refused after an unclear try", known("refused", { unsure: true }), false],
])("whether a row proves that nothing is out: %s", (_, one, isProved) => {
  expect(proofOf(one) !== undefined).toBe(isProved);
});

it("a place that may be out waits only if it was asked about", () => {
  expect(standingOf(known("earlier"))).toBeUndefined();
  expect(standingOf(known("earlier", { word_at: "10" }))).toBeDefined();
  expect(standingOf(row({ state: "handed" }))).toBeUndefined();
});

it("only what waits in line has a proof while it is handed over", () => {
  const line = createLine();
  const handed = row({ state: "handed", token: "t" });
  expect(line.proofFor(handed)).toBeUndefined();
  line.enter("t");
  expect(line.proofFor(handed)).toBeDefined();
  // It has begun, with another token.
  expect(line.proofFor({ ...handed, token: "u" })).toBeUndefined();
  line.leave("t");
  expect(line.proofFor(handed)).toBeUndefined();
  expect(() => neverHanded(handed)).toThrow(/Nobody can say/);
});

it("nothing says 'not sent' without a proof", () => {
  const stopped = { kind: "stopped", reason: "Late." } as const;
  // @ts-expect-error The proof is missing.
  noted(stopped);
  // @ts-expect-error A place that has failed needs one, too.
  record("x", { sends: 1 }, { status: "FAILED", error: "It wasn't sent." });
  // @ts-expect-error And one that waits.
  record("x", { sends: 1 }, { status: "QUEUED" });
  // @ts-expect-error One that is left out says what may be out.
  record("x", { sends: 1 }, { status: "SKIPPED" });
  // @ts-expect-error "Running" is no final answer.
  saidByEngine({ kind: "running" });
  const changes: Change[] = [
    // @ts-expect-error A row gets no result by hand,
    { state: "known", result: JSON.stringify(stopped) },
    // @ts-expect-error isn't free without a proof,
    { state: "ready" },
    // @ts-expect-error and doesn't lose its doubt.
    { unsure: false },
    { state: "claimed", unsure: true },
  ];
  expect(changes).toHaveLength(4);
});

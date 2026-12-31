/** The start and the end of AI on a Switchboard. */
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { SubgraphArgs } from "@powerhousedao/reactor-api";
import { PEOPLE, refusal } from "../testing.js";
import { MastheadApiSubgraph } from "../index.js";
import { createTestAiApi } from "./testing.js";

const test = await createTestAiApi();
afterAll(() => test.destroy());
beforeEach(() => test.clear());
afterEach(() => {
  vi.useRealTimers();
});

it("starts with the subgraph, and its timer ends on disconnect", async () => {
  await test.restart();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const base = createTestRelationalDb();
  const route = () => ({ dispose: () => {} });
  const subgraph = new MastheadApiSubgraph({
    relationalDb: base,
    http: { baseUrl: "https://a.example", route, nodeRoute: route },
  } as unknown as SubgraphArgs);
  await subgraph.onSetup();
  await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
  await subgraph.onDisconnect();
  expect(vi.getTimerCount()).toBe(0);
  await base.destroy();
});

it("says what is wrong with a setting that keeps it from starting", async () => {
  test.env.MASTHEAD_AI_MONTHLY_USD = "plenty";
  await test.restart();
  await expect(test.run("mastheadAi", {}, PEOPLE.admin)).rejects.toMatchObject(
    refusal("AI_NOT_READY", /its budget for the month/),
  );
  delete test.env.MASTHEAD_AI_MONTHLY_USD;
  await expect(test.run("mastheadAi", {})).resolves.toMatchObject({
    available: true,
  });
});

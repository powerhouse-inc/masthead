/** Attempts to get past the policies, each against a real reactor. */
import {
  createAction,
  initializeAuth,
  moveGrant,
  removeGrant,
  setGrant,
  type Action,
} from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { PEOPLE } from "../testing.js";
import {
  createTestReactor,
  newSigner,
  type Newsroom,
  type Person,
  type TestReactor,
} from "../testing-reactor.js";

const { actions } = Post;
const at = "2026-01-01T00:00:00.000Z";
const ada = { id: PEOPLE.author };
const eli = { id: PEOPLE.editor };

let reactor: TestReactor;
let room: Newsroom;
let postId: string;
let people: Record<"author" | "editor" | "stranger", Person>;
// The reactor says on the console which signatures it refuses.
const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
beforeAll(async () => {
  reactor = await createTestReactor();
  room = await reactor.newsroom();
  people = {
    author: await reactor.person(PEOPLE.author),
    editor: await reactor.person(PEOPLE.editor),
    stranger: await reactor.person(PEOPLE.stranger),
  };
}, 60_000);
beforeEach(async () => {
  postId = await room.post(ada.id);
});
afterAll(() => {
  warn.mockRestore();
  return reactor.stop();
});

const global = (type: string, input: unknown) =>
  createAction(type, input, undefined, undefined, "global");
const comment = (by: { id: string }) =>
  actions.addComment({ id: "c", text: "Hm", by, at });

/** Expects a no from the reactor itself, and a post that is as it was. */
async function expectRefused(
  person: Person,
  list: Action[],
  reason = /^denied$/,
) {
  const { state } = await reactor.readPost(postId);
  const outcome = await person.attempt(postId, list);
  expect([list.at(-1)?.type, outcome]).toEqual([
    list.at(-1)?.type,
    expect.stringMatching(reason),
  ]);
  expect((await reactor.readPost(postId)).state).toEqual(state);
}

/** The action with the person's signature, for this or another post. */
async function sign(
  { signer }: Pick<Person, "signer">,
  action: Action,
  documentId = postId,
): Promise<Action> {
  const target = { documentId, branch: "main" };
  const signature = await signer.signAction(action, target);
  const { user, app } = signer;
  const signed = { signer: { user, app, signatures: [signature] } };
  return { ...action, context: signed } as Action;
}

describe.each(["author", "editor"] as const)("the %s", (who) => {
  it("can't act for somebody else, or for nobody", async () => {
    const other = who === "author" ? eli : ada;
    const mine = people[who].by;
    for (const by of [
      other,
      undefined,
      null,
      [mine],
      { id: mine },
      { id: null },
    ]) {
      await expectRefused(people[who], [
        global("EDIT_CONTENT", { body: "x", by, at }),
      ]);
      await expectRefused(people[who], [
        global("ADD_COMMENT", { id: "c", text: "x", by, at }),
      ]);
    }
    await expectRefused(people[who], [global("EDIT_CONTENT", null)]);
  });

  it("can't hide such an action behind a good one", () =>
    expectRefused(people[who], [
      actions.editBrief({ brief: "Fine", by: people[who].by, at }),
      comment(who === "author" ? eli : ada),
    ]));
});

describe.each(["author", "editor", "stranger"] as const)("the %s", (who) => {
  it("can't change the post's rules", async () => {
    const all = {
      id: "mine",
      description: "",
      effect: "allow",
      principal: { address: PEOPLE[who] },
      capability: { can: "execute" },
    } as const;
    for (const action of [
      setGrant({ grant: all }),
      setGrant({ grant: { ...all, id: "authors-write-own" } }),
      removeGrant({ id: "server" }),
      moveGrant({ id: "server", index: 5 }),
      initializeAuth({ version: 1, grants: [all] }),
    ]) {
      await expectRefused(people[who], [action]);
    }
  });

  it("can't replace or delete the post", async () => {
    const { state } = await reactor.readPost(postId);
    const initialState = structuredClone(state);
    initialState.global.status = "APPROVED";
    const document = (type: string, input: object) =>
      createAction(
        type,
        { documentId: postId, ...input },
        undefined,
        undefined,
        "document",
      );
    for (const [fromVersion, toVersion] of [
      [0, 1],
      [1, 1],
      [1, 2],
    ]) {
      const model = "masthead/post";
      await expectRefused(people[who], [
        document("UPGRADE_DOCUMENT", {
          model,
          fromVersion,
          toVersion,
          initialState,
        }),
      ]);
    }
    await expectRefused(people[who], [document("DELETE_DOCUMENT", {})]);
    const [creation] = await reactor.operations(postId, "document");
    await expectRefused(
      people[who],
      [document("CREATE_DOCUMENT", creation.action.input as object)],
      /^(denied|refused)/,
    );
    await expectRefused(
      people[who],
      [document("PURGE_DOCUMENT", { purgedAtUtcIso: at })],
      /^(denied|refused)/,
    );
  });

  it("changes nothing that counts on another branch", async () => {
    const { state } = await reactor.readPost(postId);
    const edit = actions.editContent({ body: "x", by: people[who].by, at });
    await people[who].attempt(postId, [edit], "evil");
    await people[who].attempt(
      postId,
      [initializeAuth({ version: 1, grants: [] })],
      "evil",
    );
    expect((await reactor.readPost(postId)).state).toEqual(state);
  });
});

describe("a signature", () => {
  it("counts only for the address its key was issued to", async () => {
    const liar = await newSigner(eli.id);
    await expectRefused(
      people.author,
      [await sign({ signer: liar }, comment(eli))],
      /SIGNER_UNAUTHORIZED/,
    );
  });

  it("counts only for the action as it was signed, and its post", async () => {
    const signed = await sign(people.editor, comment(eli));
    const elsewhere = await sign(
      people.editor,
      comment(eli),
      room.publicationId,
    );
    for (const changed of [
      { ...signed, input: { ...(signed.input as object), text: "Approved!" } },
      { ...signed, timestampUtcMs: new Date(Date.now() - 5000).toISOString() },
      { ...signed, id: crypto.randomUUID() },
      elsewhere,
    ]) {
      await expectRefused(people.author, [changed], /HASH_MISMATCH/);
    }
    // Unchanged, it doesn't matter who brings it.
    await expect(people.author.attempt(postId, [signed])).resolves.toBe(
      "applied",
    );
  });

  it("with capitals in the address isn't the person's", async () => {
    const shouted = PEOPLE.editor.toUpperCase().replace("0X", "0x");
    const capital = await reactor.newPerson(shouted);
    const refused = await capital.attempt(postId, [comment(eli)]);
    expect(refused).toBe("denied");
    await expect(
      capital.attempt(postId, [comment({ id: shouted })]),
    ).resolves.toMatch(/lower case/);
  });
});

describe("what comes by sync", () => {
  it("is judged like everything else", async () => {
    const edit = (by: { id: string }, body: string) =>
      actions.editContent({ body, by, at });
    const bodyAfter = async (person: Person, action: Action) => {
      await reactor.sync(postId, person, action);
      return (await reactor.readPost(postId)).state.global.body;
    };
    await expect(bodyAfter(people.author, edit(ada, "Mine"))).resolves.toBe(
      "Mine",
    );
    const rae = await reactor.person(PEOPLE.reader);
    await expect(bodyAfter(rae, edit(rae.by, "Rae's"))).resolves.toBe("Mine");
    await expect(bodyAfter(rae, edit(ada, "Rae's"))).resolves.toBe("Mine");
    await expect(bodyAfter(people.stranger, edit(ada, "Sam's"))).resolves.toBe(
      "Mine",
    );
    const { grants } = (await reactor.readPost(postId)).state.auth;
    const [grant] = grants;
    await bodyAfter(people.author, setGrant({ grant: { ...grant, id: "x" } }));
    expect((await reactor.readPost(postId)).state.auth.grants).toEqual(grants);
  });
});

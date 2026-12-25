/**
 * The Switchboard's own permission system, for both test bases: Powerhouse's
 * rules over tables in memory, and what its GraphQL lets people do past
 * Masthead's API.
 */
import type { IReactorClient } from "@powerhousedao/reactor";
import {
  DocumentPermissionService,
  DocumentPermissionSnapshot,
  type AuthorizationConfig,
  type DocumentPermissionLevel,
  type IAuthorizationService,
} from "@powerhousedao/reactor-api";
import type { Action } from "document-model";
import { readFile } from "node:fs/promises";
import { findPackageJSON } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

/** Lets everything else that is waiting run first. */
export const moment = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

/** Protection, owners and grants. The decisions on them are Powerhouse's own. */
export class Permissions extends DocumentPermissionService {
  readonly protected = new Set<string>();
  readonly owners = new Map<string, string>();
  readonly grants = new Map<string, Map<string, DocumentPermissionLevel>>();
  /** Who gave each grant, by document and address. */
  readonly givers = new Map<string, string>();
  /** Operations that single people may run, by document. */
  readonly operations = new Map<string, Map<string, Set<string>>>();

  constructor() {
    // Every table is read below. Nothing is cached, so that a test may write to
    // the maps directly.
    super(undefined as never, undefined, {
      ttlMs: 0,
      maxEntries: 1,
      now: Date.now,
    });
  }

  /** Who holds what on a document. */
  of(id: string) {
    const grants =
      this.grants.get(id) ?? new Map<string, DocumentPermissionLevel>();
    this.grants.set(id, grants);
    return grants;
  }

  /** The person's grant, for a test to look at. */
  grant(id: string, address: string) {
    return this.grants.get(id)?.get(address.toLowerCase());
  }

  override loadPermissionSnapshots(ids: string[]) {
    return Promise.resolve(
      new Map(
        ids.map((id) => [
          id,
          new DocumentPermissionSnapshot(
            id,
            this.protected.has(id),
            this.owners.get(id) ?? null,
            this.grants.get(id) ?? new Map<string, DocumentPermissionLevel>(),
            this.operations.get(id) ?? new Map<string, Set<string>>(),
          ),
        ]),
      ),
    );
  }

  override async getDocumentProtection(documentId: string) {
    await moment();
    return {
      documentId,
      protected: this.protected.has(documentId),
      ownerAddress: this.owners.get(documentId) ?? null,
    };
  }

  override async getDocumentPermissions(documentId: string) {
    await moment();
    const then = new Date(0);
    return [...(this.grants.get(documentId) ?? [])].map(
      ([userAddress, permission]) => ({
        documentId,
        userAddress,
        permission,
        grantedBy: this.givers.get(`${documentId} ${userAddress}`) ?? "",
        createdAt: then,
        updatedAt: then,
      }),
    );
  }

  override async getUserDocuments(address: string) {
    const all = await Promise.all(
      [...this.grants.keys()].map((id) => this.getDocumentPermissions(id)),
    );
    const theirs = address.toLowerCase();
    return all.flat().filter(({ userAddress }) => userAddress === theirs);
  }

  override async grantPermission(
    documentId: string,
    address: string,
    permission: DocumentPermissionLevel,
    giver: string,
  ) {
    await moment();
    const userAddress = address.toLowerCase();
    const grantedBy = giver.toLowerCase();
    this.of(documentId).set(userAddress, permission);
    this.givers.set(`${documentId} ${userAddress}`, grantedBy);
    const now = new Date();
    return {
      documentId,
      userAddress,
      permission,
      grantedBy,
      createdAt: now,
      updatedAt: now,
    };
  }

  override async revokePermission(documentId: string, address: string) {
    await moment();
    this.of(documentId).delete(address.toLowerCase());
  }

  override async grantOperationPermission(
    documentId: string,
    operationType: string,
    address: string,
    grantedBy: string,
  ) {
    await moment();
    const userAddress = address.toLowerCase();
    const byOperation =
      this.operations.get(documentId) ?? new Map<string, Set<string>>();
    this.operations.set(documentId, byOperation);
    const holders = byOperation.get(operationType) ?? new Set<string>();
    byOperation.set(operationType, holders.add(userAddress));
    const createdAt = new Date();
    return { documentId, operationType, userAddress, grantedBy, createdAt };
  }

  override async revokeOperationPermission(
    documentId: string,
    operationType: string,
    address: string,
  ) {
    await moment();
    const byOperation = this.operations.get(documentId);
    byOperation?.get(operationType)?.delete(address.toLowerCase());
  }

  override async setDocumentProtection(id: string, on: boolean) {
    await moment();
    if (on) this.protected.add(id);
    else this.protected.delete(id);
  }

  override async setDocumentOwner(id: string, address: string) {
    await moment();
    this.owners.set(id, address.toLowerCase());
  }
}

// ── the rules ─────────────────────────────────────────────────────────────

type Reads = Pick<IReactorClient["read"], "getIncomingRelationships">;

/**
 * Powerhouse's own service. The package doesn't export it, so this looks for
 * the file that has it.
 */
const createAuthorizationService = await (async () => {
  const manifest = findPackageJSON(
    "@powerhousedao/reactor-api",
    import.meta.url,
  );
  if (!manifest) throw new Error("There is no @powerhousedao/reactor-api");
  const dist = join(dirname(manifest), "dist");
  const index = await readFile(join(dist, "index.mjs"), "utf8");
  const found =
    /import \{[^}]*?([\w$]+) as createAuthorizationService\b[^}]*\} from "([^"]+)"/.exec(
      index,
    );
  if (!found) throw new Error("createAuthorizationService has moved");
  const [, name, file] = found;
  const chunk = (await import(
    /* @vite-ignore */ pathToFileURL(join(dist, file)).href
  )) as Record<string, unknown>;
  return chunk[name] as (
    config: AuthorizationConfig,
    permissions: DocumentPermissionService,
    parentsOf: (documentId: string) => Promise<string[]>,
  ) => IAuthorizationService;
})();

/** The Switchboard's rules, as its server puts them together. */
export const authorization = (
  policy: AuthorizationConfig["policy"],
  admins: string[],
  permissions: Permissions,
  read: Reads,
): IAuthorizationService =>
  createAuthorizationService(
    { policy, admins, defaultProtection: false },
    permissions,
    async (documentId) => {
      try {
        const page = await read.getIncomingRelationships(documentId, "child");
        return page.results.map(({ header }) => header.id);
      } catch {
        return [];
      }
    },
  );

// ── past Masthead ─────────────────────────────────────────────────────────

type DocumentId = Parameters<IAuthorizationService["canWrite"]>[0];

/**
 * What the Switchboard's own GraphQL, `/graphql/r`, lets a person do. It asks
 * its tables, and signs whatever comes unsigned with its own key.
 */
export function doorsOf(
  rules: IAuthorizationService,
  permissions: Permissions,
  client: {
    write: Pick<
      IReactorClient["write"],
      "execute" | "addRelationship" | "deleteDocument"
    >;
  },
) {
  const check = async (allowed: Promise<boolean>) => {
    if (!(await allowed)) throw new Error("FORBIDDEN");
  };
  const manage = (id: string, person: string) =>
    check(rules.canManage(id as DocumentId, person));
  return {
    /** Hangs the child under the parent, and with it whoever may write there. */
    async link(person: string, parentId: string, childId: string) {
      await check(rules.canWrite(parentId as DocumentId, person));
      await check(rules.canWrite(childId as DocumentId, person));
      const linked = await client.write.addRelationship(
        parentId,
        childId,
        "child",
      );
      await linked.readable;
    },

    /** Sends actions that nobody has signed. */
    async send(person: string, documentId: string, ...actions: Action[]) {
      for (const { type } of actions) {
        await check(rules.canMutate(documentId as DocumentId, type, person));
      }
      const sent = await client.write.execute(documentId, "main", actions);
      await sent.readable;
    },

    /** Deletes a document. For that, it asks for no single operation. */
    async remove(person: string, documentId: string) {
      await check(rules.canWrite(documentId as DocumentId, person));
      const removed = await client.write.deleteDocument(documentId);
      await removed.readable;
    },

    async grant(
      person: string,
      documentId: string,
      to: string,
      level: DocumentPermissionLevel,
    ) {
      await manage(documentId, person);
      await permissions.grantPermission(documentId, to, level, person);
    },

    async protect(person: string, documentId: string, on: boolean) {
      await manage(documentId, person);
      await permissions.setDocumentProtection(documentId, on);
    },
  };
}

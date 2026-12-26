/** How the permission tables tell our documents from those that look like it. */
import { switchboard } from "./switchboard.js";

/**
 * Notes that the API has made the document, once it has. Whoever can create one
 * can copy any field of ours, even with the Switchboard's signature, protect it
 * and give it away to any address. But the tables say who gave each right, and
 * nobody else can give one as the Switchboard's key.
 */
export async function mark(documentId: string): Promise<void> {
  const { permissions, host } = switchboard();
  await permissions.grantPermission(documentId, host.key, "READ", host.key);
}

/** The ids of all documents with the mark, whatever has become of them. */
export async function allMarked(): Promise<string[]> {
  const { permissions, host } = switchboard();
  const own = host.key.toLowerCase();
  const rights = await permissions.getUserDocuments(own);
  return rights
    .filter(({ grantedBy }) => grantedBy === own)
    .map(({ documentId }) => documentId);
}

/** Takes the mark back, from a document that will be deleted. */
export async function unmark(documentId: string): Promise<void> {
  const { permissions, host } = switchboard();
  await permissions.revokePermission(documentId, host.key);
}

/** Whether the API has made the document, and nobody else has got it since. */
export async function isMarked(documentId: string): Promise<boolean> {
  const { permissions, host } = switchboard();
  const own = host.key.toLowerCase();
  const [access, grants] = await Promise.all([
    permissions.getDocumentProtection(documentId),
    permissions.getDocumentPermissions(documentId),
  ]);
  return (
    access.protected &&
    access.ownerAddress === own &&
    grants.some(
      ({ userAddress, grantedBy }) => userAddress === own && grantedBy === own,
    )
  );
}

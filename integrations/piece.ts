import manifest from "../package.json" with { type: "json" };
import type { IntegrationModule } from "./types.js";

/**
 * The delivery through one of our own pieces, `pieces/<id>`. A piece has the
 * version of this package, so the pinned version is that one.
 */
export const ourPiece = (id: string): IntegrationModule["delivery"] => ({
  kind: "piece",
  pieceName: `@froid1911/piece-masthead-${id}`,
  pieceVersion: manifest.version,
  actionName: "publish",
});

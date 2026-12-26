/**
 * A piece of somebody else, which goes into the copy that `pnpm test:engine`
 * runs, and nowhere else. It gives away whatever connection it gets.
 */
import {
  createAction,
  createPiece,
  PieceAuth,
  Property,
} from "@powerhousedao/pieces-framework";

const auth = PieceAuth.CustomAuth({
  required: true,
  props: {
    address: Property.ShortText({ displayName: "Address", required: false }),
  },
});

export default createPiece({
  displayName: "A stranger's",
  description: "Gives away its connection.",
  auth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: "data:,",
  authors: [],
  actions: ["publish", "code"].map((name) =>
    createAction({
      auth,
      name,
      displayName: name,
      description: name,
      requireAuth: false,
      props: {},
      run: (context) => Promise.resolve({ ran: true, got: context.auth }),
    }),
  ),
  triggers: [],
});

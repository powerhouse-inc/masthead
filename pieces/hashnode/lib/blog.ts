import { PostRefused } from "../../shared/errors.js";
import { graphql, type HashnodeSignIn, hostOf } from "./api.js";

export interface Blog {
  id: string;
  members?: {
    edges?: { node?: { role?: unknown; user?: { id?: unknown } } }[];
  };
}

/** The blog at the address entered. Hashnode answers only for Pro blogs. */
export async function blogOf(
  signIn: HashnodeSignIn,
  fields = "id",
): Promise<Blog> {
  const { publication } = await graphql(
    signIn,
    `query ($host: String!) { publication(host: $host) { ${fields} } }`,
    { host: hostOf(signIn) },
  );
  const blog = publication as Blog | null;
  if (typeof blog?.id !== "string") {
    throw new PostRefused(
      "Hashnode knows no blog at this address. Enter your blog's address, such as yourname.hashnode.dev.",
    );
  }
  return blog;
}

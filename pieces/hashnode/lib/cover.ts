import { PostRefused, Unclear } from "../../shared/errors.js";
import { checkAnswer, request } from "../../shared/http.js";
import { graphql, HASHNODE, type HashnodeSignIn } from "./api.js";

/**
 * Stores the image with Hashnode, so the post doesn't depend on Masthead, and
 * returns its address. It is shown nowhere until a post uses it.
 * https://github.com/Hashnode/gql-skill/blob/main/skills/gql-api/references/recipes.md
 */
export async function uploadCover(signIn: HashnodeSignIn, file: File) {
  const { createImageUploadURL } = await graphql(
    signIn,
    "mutation ($input: CreateImageUploadInput!) { createImageUploadURL(input: $input) { presignedPut { url key } } }",
    { input: { contentType: file.type } },
  );
  const { url, key } =
    (
      createImageUploadURL as {
        presignedPut?: { url?: unknown; key?: unknown };
      } | null
    )?.presignedPut ?? {};
  if (typeof url !== "string" || typeof key !== "string") {
    throw new Unclear("Hashnode's answer to the upload can't be read.");
  }
  // The address allows this one upload, without the token.
  const stored = await request({
    method: "PUT",
    url,
    body: file,
    timeoutMs: 90_000,
  });
  checkAnswer(stored, HASHNODE);
  const { confirmImageUpload } = await graphql(
    signIn,
    "mutation ($input: ConfirmImageUploadInput!) { confirmImageUpload(input: $input) { ok cdnUrl } }",
    { input: { key } },
  );
  const result = confirmImageUpload as {
    ok?: unknown;
    cdnUrl?: unknown;
  } | null;
  if (result?.ok !== true || typeof result.cdnUrl !== "string") {
    throw new PostRefused(
      "Hashnode didn't take the image. Choose a smaller one. Nothing was posted.",
    );
  }
  return result.cdnUrl;
}

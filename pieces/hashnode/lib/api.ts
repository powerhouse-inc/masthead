/**
 * Hashnode's GraphQL API, read on 2026-12-25 in Hashnode's own description of
 * it, last changed 2026-10-01, with its schema:
 * https://github.com/Hashnode/gql-skill/tree/main/skills/gql-api
 * Since 2026-05-13 it needs a paid plan:
 * https://hashnode.com/changelog/2026-05-13-graphql-api-paid-access
 */
import { PostRefused, SignInExpired, Unclear } from "../../shared/errors.js";
import {
  checkAnswer,
  type PlatformAnswers,
  request,
  serverAddress,
} from "../../shared/http.js";

/** An object, so that the tests can put their own server in its place. */
export const HASHNODE_API = { address: "https://gql-beta.hashnode.com" };

export interface HashnodeSignIn {
  token: string;
  blog: string;
}

interface GraphQLError {
  message?: unknown;
  path?: unknown[];
  extensions?: { code?: unknown };
}

const errorsOf = (json: unknown): GraphQLError[] => {
  const errors = (json as { errors?: unknown } | null)?.errors;
  return Array.isArray(errors) ? (errors as GraphQLError[]) : [];
};

const messageOf = (error?: GraphQLError) =>
  typeof error?.message === "string" ? error.message : "";

const SIGN_IN_ADVICE = "Make a new token on Hashnode and connect again.";

export const HASHNODE: PlatformAnswers = {
  name: "Hashnode",
  reason: ({ json }) => messageOf(errorsOf(json)[0]),
  signInAdvice: SIGN_IN_ADVICE,
};

/** The blog's host, whatever page of it was typed. */
export const hostOf = ({ blog }: HashnodeSignIn) =>
  new URL(serverAddress(blog)).host;

/** The codes with which Hashnode says that it did nothing. */
const REFUSED = new Set([
  "FORBIDDEN",
  "NOT_FOUND",
  "BAD_USER_INPUT",
  "GRAPHQL_VALIDATION_FAILED",
]);

/** A "no" that comes with a 200, as GraphQL does it. */
function refusalOf(error: GraphQLError): Error {
  const code = String(error.extensions?.code);
  const said = messageOf(error);
  if (/active Pro plan/i.test(said)) {
    return new PostRefused(
      "Hashnode lets only blogs with a paid Pro plan post from outside. In your blog's dashboard, open Billing and choose Upgrade to Pro.",
    );
  }
  if (code === "UNAUTHENTICATED") {
    return new SignInExpired(
      `Hashnode doesn't accept this token. ${SIGN_IN_ADVICE}`,
      said,
    );
  }
  return REFUSED.has(code)
    ? new PostRefused("Hashnode refused this.", said)
    : new Unclear("Hashnode reported an error.", said);
}

/**
 * Sends one query or mutation and returns its data. A "no" is certain only if
 * there is no data and nothing inside a result failed: an error deeper down,
 * such as in the address of a new post, means that the post exists.
 */
export async function graphql(
  { token }: HashnodeSignIn,
  query: string,
  variables: object = {},
  timeoutMs = 8000,
): Promise<Record<string, unknown>> {
  const answer = await request({
    method: "POST",
    url: HASHNODE_API.address,
    headers: { Authorization: `Bearer ${token.trim()}` },
    json: { query, variables },
    timeoutMs,
  });
  checkAnswer(answer, HASHNODE);
  const data = (answer.json as { data?: Record<string, unknown> } | null)?.data;
  const errors = errorsOf(answer.json);
  if (errors.length > 0) {
    const [error] = errors;
    const isWhole = errors.every(({ path }) => (path?.length ?? 0) <= 1);
    const hasData = Object.values(data ?? {}).some((value) => value != null);
    if (isWhole && !hasData) throw refusalOf(error);
    throw new Unclear("Hashnode reported an error.", messageOf(error));
  }
  if (!data) throw new Unclear("Hashnode's answer can't be read.");
  return data;
}

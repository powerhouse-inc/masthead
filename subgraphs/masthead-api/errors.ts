/** What the caller of the API is told when something can't be done. */
// Types only: the processor uses this file, and what it imports is also part of
// Connect's page, which can't hold the server's library.
import type { BaseSubgraph, SchemaBuilder } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import type * as publicationErrors from "../../document-models/publication/v1/errors.js";

/**
 * A reason the caller can read, with a code for the app, and whatever else the
 * app needs to go on. Never the text of a post.
 */
export const problem = (
  code: string,
  message: string,
  more: Record<string, unknown> = {},
) => new GraphQLError(message, { extensions: { ...more, code } });

/**
 * Whether an error is meant for the caller. Tells it by its name, because the
 * Switchboard may have a copy of `graphql` of its own.
 */
export const isAnswer = (error: unknown): error is GraphQLError =>
  error instanceof Error && error.name === "GraphQLError";

/**
 * The errors that publications declare, for people. A reducer's own message is
 * for developers and may name an internal id. Posts have `post-errors.ts`.
 */
const PLAIN: Record<keyof typeof publicationErrors, string> = {
  AlreadySetUp: "This publication exists already. Reload the page.",
  NotSetUp:
    "This drive isn't a publication. Open the drive of one, or create a new one.",
  BlankName: "The name is missing. Enter one and try again.",
  InvalidSlug:
    "An address has up to 60 lowercase letters and digits, joined by single hyphens, such as the-daily. Change it and try again.",
  InvalidId: "This isn't a wallet address in lower case. Enter it again.",
  InvalidRules: "Choose 1 to 5 approvals.",
  InvalidBudget: "Enter a monthly budget of 0 or more.",
  InvalidDelay: "Enter a delay of 0 minutes up to 7 days.",
  DuplicateMember:
    "This person is already a member. Change their role in the list of members.",
  MemberNotFound: "This person isn't a member any more. Reload the page.",
  LastAdmin: "A publication needs an admin. Make someone else an admin first.",
  InvalidTime: "Choose a weekday, and a time from 00:00 to 23:59.",
  SlotNotFound: "This slot doesn't exist any more. Reload the page.",
  PresetNotFound: "This preset doesn't exist any more. Reload the page.",
  ChannelNotFound: "This channel doesn't exist any more. Reload the page.",
  TwoMainPlaces: "There can be one main place only. Choose which one it is.",
  MainPlaceNeeded:
    "Teasers and copies point to a main place. Choose a main place, too.",
  DuplicateDestination:
    "Each channel can be chosen once. Remove the extra one.",
  ChannelModuleFixed:
    "A channel can't move to another service. Add a new channel instead.",
  BuiltInChannel:
    "The blog is built in: there is one, and it can't be removed. You can switch it off.",
};

/** What each error means for people, by its name. */
export type Words = Record<string, string | undefined>;

/**
 * The refusal of a declared error, with its code and name. Any other one means
 * that the input has no form that a document takes. Its message is for
 * developers, and could hold a part of the input.
 */
export function refusal(
  error: { name: string; errorCode: string },
  words: Words = PLAIN,
): GraphQLError {
  const message = words[error.name];
  if (message === undefined) {
    return problem(
      "INVALID",
      "The app sent something that can't be stored. Reload the page and try again.",
    );
  }
  // As the library's own `rejectionGraphQLError` has it.
  return problem(error.errorCode, message, { errorName: error.name });
}

/**
 * A failure for the log, without its stack. A cause in words is what whoever
 * reads the log has to set: people at the page don't read it.
 */
export function logFailure(what: string, error: unknown) {
  const reason = error instanceof Error ? error.message : String(error);
  const { cause } = Object(error) as { cause?: unknown };
  const toSet = typeof cause === "string" ? ` (${cause})` : "";
  console.error(`[masthead] ${what}: ${reason}${toSet}`);
}

type Resolve<TCall, TResult> = (call: TCall) => TResult | Promise<TResult>;

/** Without its stack, which Apollo sends to the caller in development. */
function withoutStack(error: GraphQLError): GraphQLError {
  error.stack = error.message;
  return error;
}

/** Passes on what is meant for the caller, and logs and hides the rest. */
const plainly =
  <TCall, TResult>(name: string, resolve: Resolve<TCall, TResult>) =>
  async (call: TCall): Promise<TResult> => {
    try {
      return await resolve(call);
    } catch (error) {
      if (isAnswer(error)) throw withoutStack(error);
      logFailure(`${name} failed`, error);
      throw withoutStack(
        problem(
          "INTERNAL_SERVER_ERROR",
          "Something went wrong. Try again in a moment.",
        ),
      );
    }
  };

/** The builders for the API's schema, whose queries and mutations fail plainly. */
export const withPlainErrors = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SchemaBuilder<TSubgraph> => ({
  ...schema,
  query: (name, spec) =>
    schema.query(name, { ...spec, resolve: plainly(name, spec.resolve) }),
  mutation: (name, spec) =>
    schema.mutation(name, { ...spec, resolve: plainly(name, spec.resolve) }),
});

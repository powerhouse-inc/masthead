/**
 * One question to a text model, with an answer in JSON. An answer that can't
 * be used is asked for once more, within the same reservation. A call without
 * a clear answer never is.
 */
import type { z } from "zod";
import { readAnswer } from "./answers.js";
import type { Message } from "./client.js";
import type { Asker } from "./deps.js";
import type { Kit } from "./kit.js";
import { highestPrice, meterOf } from "./meter.js";
import { cutOff, SEARCHED, tooLong, unreadable } from "./problems.js";
import { messagesFor, type Again, type Task } from "./prompts.js";

const MOST_MATERIAL = 200_000;
/** Reserved for what is added when the model is asked once more. */
const AGAIN_BYTES = 16_000;

const NOT_READABLE: Again = {
  note: "You were asked this before, and your answer couldn't be read as the JSON described. This time, write valid JSON: escape quotation marks and line breaks inside texts.",
};

export interface Question<T> extends Task {
  schema: z.ZodType<T>;
  maxTokens: number;
  /** What is wrong with an answer, if it is worth asking once more. */
  review?: (answer: T) => Again | null;
  /** Puts the second answer together with the first. Else it replaces it. */
  merge?: (first: T, second: T) => T;
}

const bytesOf = (messages: Message[]) =>
  messages.reduce((sum, { content }) => sum + Buffer.byteLength(content), 0);

export interface Answered<T> {
  answer: T;
  /** Sentences to show beside the result. */
  notes: string[];
}

export async function ask<T>(
  kit: Kit,
  { publication, actorId }: Asker,
  { schema, review, merge, ...task }: Question<T>,
): Promise<Answered<T>> {
  const { client, models, budget } = kit;
  const length = Object.values(task.material).join("").length;
  if (length + task.request.length > MOST_MATERIAL) throw tooLong();

  const access = await client.access(publication.id);
  const model = await models.chosen("text", publication.id);
  const maxTokens = Math.min(task.maxTokens, model.maxOutputTokens);
  const optionsFor = (messages: Message[], more = 0) => ({
    inputBytes: bytesOf(messages) + more,
    maxTokens,
  });

  const messages = messagesFor(publication, task);
  const reservation = await budget.reserve(
    publication.id,
    actorId,
    highestPrice("text", model, optionsFor(messages)) +
      highestPrice("text", model, optionsFor(messages, AGAIN_BYTES)),
    access.own,
    { kind: "text", model: model.id },
  );
  const meter = meterOf(kit, reservation, {
    kind: "text",
    model,
    publicationId: publication.id,
    own: access.own,
  });

  const notes = new Set<string>();
  const send = async (sent: Message[]) => {
    const outcome = await meter.pay(optionsFor(sent), () =>
      client.chat(access.key, {
        model: model.id,
        messages: sent,
        maxTokens,
        // A little thought is enough for these, and it is paid for, too.
        effort: model.efforts.includes("low") ? "low" : undefined,
      }),
    );
    if (outcome.searched) notes.add(SEARCHED);
    return outcome;
  };
  const answered = (answer: T): Answered<T> => ({ answer, notes: [...notes] });

  try {
    const first = await send(messages);
    if (!first.ok) throw first.error;
    const answer = readAnswer(first.value.text, schema);
    // It would run out of room again.
    if (answer === null && first.value.cut) throw cutOff();
    const again = answer === null ? NOT_READABLE : review?.(answer);
    if (answer !== null && !again) return answered(answer);

    const more = messagesFor(publication, task, again ?? undefined);
    const second = meter.covers(optionsFor(more)) ? await send(more) : null;
    const better = second?.ok ? readAnswer(second.value.text, schema) : null;
    if (answer === null) {
      if (better !== null) return answered(better);
      throw second && !second.ok ? second.error : unreadable();
    }
    if (better === null) return answered(answer);
    return answered(merge ? merge(answer, better) : better);
  } finally {
    await meter.close();
  }
}

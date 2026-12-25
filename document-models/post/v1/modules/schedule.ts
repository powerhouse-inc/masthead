/** When the post goes out. A post may take a slot before it is approved. */
import { ph } from "document-model";
import { MissedReason, postModel } from "../definition.js";
import { Frozen, NotScheduled, NotSetUp } from "../errors.js";
import { assertNotFrozen, type State } from "./checks.js";
import { byAndAt } from "./inputs.js";

/** The post's schedule, for a step that needs one. */
export function scheduleOf(state: State): NonNullable<State["schedule"]> {
  if (state.schedule == null) {
    throw new NotScheduled("The post has no schedule.");
  }
  return state.schedule;
}

export const postSchedule = postModel.module("schedule", {
  operations: ({ global }) => ({
    schedule: global({
      input: ph.input({
        fields: {
          slotAt: ph.DateTime({
            required: true,
            description: "When the post goes out.",
          }),
          slotId: ph.OID({
            description: "The publication's slot, if the time came from one.",
          }),
          ...byAndAt,
        },
      }),
      errors: [NotSetUp, Frozen],
      reduce(state, input) {
        assertNotFrozen(state);
        state.schedule = { slotAt: input.slotAt, slotId: input.slotId ?? null };
        state.missedAt = null;
        state.missedReason = null;
      },
    }),

    unschedule: global({
      input: ph.input({ fields: byAndAt }),
      errors: [NotSetUp, Frozen, NotScheduled],
      reduce(state) {
        assertNotFrozen(state);
        scheduleOf(state);
        state.schedule = null;
      },
    }),

    markMissed: global({
      input: ph.input({
        description: "For the scheduler, when a slot passed.",
        fields: {
          reason: ph.ref(MissedReason, { required: true }),
          at: ph.DateTime({ required: true }),
        },
      }),
      errors: [NotSetUp, Frozen, NotScheduled],
      reduce(state, input) {
        assertNotFrozen(state);
        state.missedAt = scheduleOf(state).slotAt;
        state.missedReason = input.reason;
        state.schedule = null;
      },
    }),
  }),
});

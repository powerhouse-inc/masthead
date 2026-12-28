/**
 * Publishing a post, and one delivery per destination. `startPublishing` is
 * the lock: it works once, and only for a text that is approved.
 */
import { ph } from "document-model";
import {
  assertRequiredApprovals,
  pointsToMain,
} from "../../../shared/checks.js";
import {
  approvalState,
  approvedTooLateAt,
  countCompletedAt,
  currentReviews,
  destinationApprovalState,
  openRequests,
} from "../../approval.js";
import {
  destinationFingerprint,
  fingerprint,
  textAndMedia,
} from "../../fingerprint.js";
import { isAfter } from "../../times.js";
import { DeliveryStatus, postModel, Verdict } from "../definition.js";
import {
  AlreadyPublishing,
  ApprovedTooLate,
  CommentRequired,
  DeliveriesMismatch,
  DeliveryFinal,
  DeliveryNotApproved,
  DeliveryNotFound,
  DestinationNeeded,
  InvalidDelivery,
  InvalidId,
  InvalidRules,
  LinkNotFilled,
  MediaNotFound,
  MediaNotWanted,
  NotApproved,
  NotAReviewer,
  NotDue,
  NotFailed,
  NothingToReview,
  NotOnBlog,
  NotScheduled,
  NotSetUp,
  OtherText,
  OwnWords,
  TextNeeded,
  TitleNeeded,
  WrongStatus,
} from "../errors.js";
import { isBlank } from "../../complete.js";
import {
  assertComplete,
  assertLinkFilled,
  assertSameText,
  assertSetUp,
  assertStatus,
  type State,
} from "./checks.js";
import {
  inBoth,
  takeBackApprovals,
  withApprovals,
  withChangeBy,
} from "./contributors.js";
import { chosen, findDestination, publishesSame } from "./destinations.js";
import { assertIds, byAndAt, PersonInput, ReviewRulesInput } from "./inputs.js";
import { checkedVerdict } from "./review.js";
import { scheduleOf } from "./schedule.js";

type Delivery = State["deliveries"][number];

export const FirstDeliveryInput = ph.input("FirstDeliveryInput", {
  fields: {
    channelId: ph.OID({ required: true }),
    status: ph.ref(DeliveryStatus, {
      required: true,
      description:
        "QUEUED; WAITING for a teaser or a copy; or FAILED, with an error.",
    }),
    error: ph.String(),
  },
});

/** Nothing has gone out, and nothing is on its way. */
const NOT_SENT: Delivery["status"][] = [
  "WAITING",
  "QUEUED",
  "FAILED",
  "NEEDS_ACTION",
  "NEEDS_APPROVAL",
];

const isFinal = ({ status }: Delivery) =>
  status === "SENT" || status === "SKIPPED";

function findDelivery(state: State, channelId: string): Delivery {
  const delivery = state.deliveries.find(
    (candidate) => candidate.channelId === channelId,
  );
  if (delivery === undefined) {
    throw new DeliveryNotFound(`The post has no delivery for ${channelId}.`);
  }
  return delivery;
}

/** Only teasers and copies have a main post to wait for. */
function assertMayWait(state: State, channelId: string) {
  const { role } = findDestination(state, channelId);
  if (!pointsToMain(role)) {
    throw new InvalidDelivery(`${channelId} has nothing to wait for.`);
  }
}

/**
 * Skips what hasn't gone out and `needsMain`, once there is no main post for it
 * to point to.
 */
function skipWithoutMain(
  state: State,
  at: string,
  needsMain: (role: string, status: Delivery["status"]) => boolean,
) {
  for (const delivery of state.deliveries) {
    const { role } = findDestination(state, delivery.channelId);
    if (!NOT_SENT.includes(delivery.status)) continue;
    if (!needsMain(role, delivery.status)) continue;
    delivery.status = "SKIPPED";
    delivery.error = null;
    delivery.at = at;
  }
}

/** Ends the round once every delivery is final. */
function endRound(state: State, at: string) {
  if (!state.deliveries.every(isFinal)) return;
  if (state.deliveries.some(({ status }) => status === "SENT")) {
    state.status = "PUBLISHED";
    state.publishedAt = at;
    return;
  }
  // Nothing is known to be out, so the post is a draft again. What may be out
  // was skipped with a note, which nobody would see any more.
  const notes = state.deliveries.flatMap(({ error }) => error ?? []);
  state.returnReason = notes.length > 0 ? notes.join(" ") : null;
  // If a destination was changed meanwhile, the post's approvals don't cover its
  // text.
  const reopened = state.deliveries.filter(
    ({ contributors }) => contributors.length > 0,
  );
  if (reopened.length > 0) {
    state.contributors = reopened.reduce(
      (all, { contributors }) => inBoth(all, contributors),
      withApprovals(state.contributors, currentReviews(state)),
    );
    state.contentRevision += 1;
    state.updatedAt = at;
  }
  state.status = "DRAFT";
  state.approvedAt = null;
  state.publishingStartedAt = null;
  state.schedule = null;
  state.deliveries = [];
}

export const postPublishing = postModel.module("publishing", {
  operations: ({ global }) => ({
    startPublishing: global({
      input: ph.input({
        description: "For the scheduler, before the first send.",
        fields: {
          deliveries: ph.list(ph.ref(FirstDeliveryInput, { required: true }), {
            required: true,
          }),
          contentHash: ph.String({
            required: true,
            description: "The `fingerprint` of the post that is to go out.",
          }),
          rules: ph.ref(ReviewRulesInput, { required: true }),
          at: ph.DateTime({ required: true }),
        },
      }),
      errors: [
        InvalidId,
        NotSetUp,
        AlreadyPublishing,
        OtherText,
        NotApproved,
        InvalidRules,
        NotScheduled,
        NotDue,
        ApprovedTooLate,
        DestinationNeeded,
        TextNeeded,
        TitleNeeded,
        LinkNotFilled,
        DeliveriesMismatch,
        InvalidDelivery,
      ],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertSetUp(state);
        if (state.status === "PUBLISHING" || state.status === "PUBLISHED") {
          throw new errors.AlreadyPublishing(`The post is ${state.status}.`);
        }
        assertSameText(input.contentHash, fingerprint(state));
        assertRequiredApprovals(input.rules.requiredApprovals);
        if (
          state.status !== "APPROVED" ||
          state.approvedAt == null ||
          countCompletedAt(state, input.rules) === null
        ) {
          const { changesRequestedBy } = approvalState(state, input.rules);
          throw new errors.NotApproved(
            changesRequestedBy.length > 0
              ? "A reviewer still asks for changes."
              : "The post isn't approved as it is now.",
          );
        }
        const { slotAt } = scheduleOf(state);
        if (isAfter(slotAt, input.at)) {
          throw new errors.NotDue(`The post goes out at ${slotAt}.`);
        }
        const late = approvedTooLateAt(state, input.rules, slotAt);
        if (late !== null) {
          throw new errors.ApprovedTooLate(
            `The post was approved at ${late}, after its slot at ${slotAt}.`,
          );
        }
        // Changes made after `submit` may have taken something away.
        assertComplete(state);

        const channels = new Set(input.deliveries.map((d) => d.channelId));
        if (
          input.deliveries.length !== state.destinations.length ||
          !state.destinations.every((d) => channels.has(d.channelId))
        ) {
          throw new errors.DeliveriesMismatch(
            "There must be one delivery for each destination.",
          );
        }
        for (const { channelId, status, error } of input.deliveries) {
          if (status === "WAITING") {
            assertMayWait(state, channelId);
          } else if (status === "FAILED") {
            if (isBlank(error)) {
              throw new errors.InvalidDelivery(
                `The delivery to ${channelId} starts as FAILED, so it needs an error.`,
              );
            }
          } else if (status !== "QUEUED") {
            throw new errors.InvalidDelivery(
              `The delivery to ${channelId} can't start as ${status}.`,
            );
          }
        }

        state.status = "PUBLISHING";
        state.publishingStartedAt = input.at;
        state.publishRound += 1;
        state.deliveries = input.deliveries.map(
          ({ channelId, status, error }) => ({
            channelId,
            status,
            url: null,
            error: error ?? null,
            attempts: 0,
            at: input.at,
            approved: true,
            contributors: [],
            reviews: [],
          }),
        );
      },
    }),

    recordDelivery: global({
      input: ph.input({
        description:
          "Skipping the main place also skips its teasers, and the copies that wait for its link. With `SKIPPED`, `error` says that it may be out all the same.",
        fields: {
          channelId: ph.OID({ required: true }),
          status: ph.ref(DeliveryStatus, { required: true }),
          url: ph.URL(),
          error: ph.String(),
          attempts: ph.Int({ required: true }),
          by: ph.ref(PersonInput, {
            description: "Left out when the scheduler records it.",
          }),
          at: ph.DateTime({ required: true }),
        },
      }),
      errors: [
        InvalidId,
        NotSetUp,
        WrongStatus,
        DeliveryNotFound,
        DeliveryFinal,
        InvalidDelivery,
        DeliveryNotApproved,
      ],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertStatus(state, "PUBLISHING", "PUBLISHED");
        const { channelId, status } = input;
        const delivery = findDelivery(state, channelId);
        if (isFinal(delivery)) {
          throw new errors.DeliveryFinal(
            `The delivery to ${channelId} is ${delivery.status}.`,
          );
        }
        if (status === "NEEDS_APPROVAL") {
          throw new errors.InvalidDelivery(
            "Only a changed destination needs approval.",
          );
        }
        if (!delivery.approved && status !== "SKIPPED") {
          throw new errors.DeliveryNotApproved(
            `The change to ${channelId} isn't approved.`,
          );
        }
        if (status === "WAITING") assertMayWait(state, channelId);
        delivery.status = status;
        delivery.url = input.url ?? null;
        delivery.error = input.error ?? null;
        delivery.attempts = input.attempts;
        delivery.at = input.at;
        if (
          status === "SKIPPED" &&
          findDestination(state, channelId).role === "MAIN"
        ) {
          // Its link will never come. A copy may not need it, and then goes out
          // as it is.
          skipWithoutMain(
            state,
            input.at,
            (role, current) =>
              role === "TEASER" || (role === "COPY" && current === "WAITING"),
          );
        }
        endRound(state, input.at);
      },
    }),

    reopenDestination: global({
      input: ph.input({
        description:
          "Changes the one text or media that a channel refused. Fields left out stay as they are.",
        fields: {
          channelId: ph.OID({ required: true }),
          text: ph.String(),
          mediaId: ph.OID(),
          withoutMedia: ph.Boolean(),
          ...byAndAt,
        },
      }),
      errors: [
        InvalidId,
        NotSetUp,
        WrongStatus,
        DeliveryNotFound,
        NotFailed,
        MediaNotFound,
        MediaNotWanted,
        TextNeeded.describe(
          "The destination's own text and the post's body would both be blank.",
        ),
        LinkNotFilled,
      ],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertStatus(state, "PUBLISHING");
        const delivery = findDelivery(state, input.channelId);
        if (delivery.status !== "FAILED") {
          throw new errors.NotFailed(
            `The delivery to ${input.channelId} is ${delivery.status}.`,
          );
        }
        const destination = findDestination(state, input.channelId);
        const choice = chosen(state, input, destination);
        const same = publishesSame(state, destination, choice);
        const after = textAndMedia(state, choice);
        if (isBlank(after.text)) {
          throw new errors.TextNeeded(
            `${input.channelId} would have no text: its own and the post's body are blank.`,
          );
        }
        assertLinkFilled(destination.role, after.text);
        Object.assign(destination, choice);

        // A later change starts from the same people without crediting the
        // approvals of the change before: that text may have lacked the post's
        // body or media, which this change can bring back.
        delivery.contributors = withChangeBy(
          delivery.contributors.length === 0
            ? withApprovals(state.contributors, currentReviews(state))
            : delivery.contributors,
          input.by.id,
        );
        // The same text once more doesn't answer those who want it changed.
        delivery.reviews = same ? openRequests(delivery.reviews) : [];
        delivery.approved = false;
        delivery.status = "NEEDS_APPROVAL";
        delivery.at = input.at;
      },
    }),

    reviewDestination: global({
      input: ph.input({
        fields: {
          channelId: ph.OID({ required: true }),
          verdict: ph.ref(Verdict, { required: true }),
          comment: ph.String(),
          contentHash: ph.String({
            required: true,
            description:
              "The `destinationFingerprint` of the destination that was read.",
          }),
          rules: ph.ref(ReviewRulesInput, { required: true }),
          ...byAndAt,
        },
      }),
      errors: [
        InvalidId,
        NotSetUp,
        WrongStatus,
        DeliveryNotFound,
        NothingToReview,
        OtherText,
        InvalidRules,
        NotAReviewer,
        CommentRequired,
        OwnWords,
      ],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertStatus(state, "PUBLISHING");
        const delivery = findDelivery(state, input.channelId);
        if (delivery.status !== "NEEDS_APPROVAL") {
          throw new errors.NothingToReview(
            `The delivery to ${input.channelId} is ${delivery.status}.`,
          );
        }
        assertSameText(
          input.contentHash,
          destinationFingerprint(state, input.channelId),
        );
        assertRequiredApprovals(input.rules.requiredApprovals);
        const verdict = checkedVerdict(
          input,
          destinationApprovalState(state, delivery, input.rules),
        );
        delivery.reviews = [...delivery.reviews, verdict];
        if (input.verdict === "REQUEST_CHANGES") {
          takeBackApprovals(delivery.contributors, input.by.id);
          delivery.status = "FAILED";
          delivery.error = verdict.comment;
          delivery.at = input.at;
        } else if (
          destinationApprovalState(state, delivery, input.rules).approved
        ) {
          delivery.approved = true;
          delivery.status = "QUEUED";
          delivery.error = null;
          delivery.at = input.at;
        }
      },
    }),

    takeOffBlog: global({
      input: ph.input({ fields: byAndAt }),
      errors: [InvalidId, NotSetUp, NotOnBlog],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertSetUp(state);
        const onBlog = state.deliveries.some(
          ({ channelId, status }) => channelId === "blog" && status === "SENT",
        );
        if (!onBlog || state.offBlogAt !== null) {
          throw new errors.NotOnBlog("The post isn't on the blog.");
        }
        state.offBlogAt = input.at;
        if (findDestination(state, "blog").role === "MAIN") {
          // They would point to a page that is gone.
          skipWithoutMain(state, input.at, pointsToMain);
        }
        if (state.status === "PUBLISHING") endRound(state, input.at);
      },
    }),
  }),
});

/**
 * The types of the masthead-api subgraph, as `ph` descriptors. Their names
 * start with Masthead, because all subgraphs share one GraphQL schema.
 */
import { hostScalars, ph } from "document-model";

export const MastheadFeatures = ph.object("MastheadFeatures", {
  description: "Whether Masthead can run on this Switchboard.",
  fields: {
    ready: ph.Boolean({
      required: true,
      description:
        "Whether the Switchboard has what Masthead needs. If not, everything is refused.",
    }),
    missing: ph.list(ph.String({ required: true }), {
      required: true,
      description: "What whoever runs the Switchboard has to do first.",
    }),
    workflows: ph.Boolean({
      required: true,
      description:
        "Whether channels can be connected. Without workflows, only the blog and hand-offs work.",
    }),
    workflowsMissing: ph.String({
      description: "Why not, and what whoever runs the Switchboard can do.",
    }),
    publishing: ph.Boolean({
      required: true,
      description:
        "Whether approved posts go out by themselves at their time. After a start it takes a moment.",
    }),
    publishingTroubles: ph.list(ph.String({ required: true }), {
      required: true,
      description:
        "What may keep posts from going out right now, such as a clock that has jumped, and what to do about it.",
    }),
    publicAddressMissing: ph.String({
      description:
        "That this Switchboard has no public https address, and what whoever runs it has to do: links to the blog lead nowhere then, its teasers don't go out, and channels get no images. Null if it has one. For admins, before they plan posts.",
    }),
    ai: ph.Boolean({
      required: true,
      description:
        "Whether the Switchboard has a key for AI. A publication may also have one of its own.",
    }),
    aiMissing: ph.list(ph.String({ required: true }), {
      required: true,
      description: "What whoever runs the Switchboard can still set for AI.",
    }),
  },
});

export const MastheadRole = ph.enum("MastheadRole", {
  values: ["ADMIN", "EDITOR", "AUTHOR"],
});

export const MastheadDestinationRole = ph.enum("MastheadDestinationRole", {
  values: ["MAIN", "TEASER", "COPY", "POST"],
});

export const MastheadMember = ph.object("MastheadMember", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    role: ph.ref(MastheadRole, { required: true }),
  },
});

export const MastheadMe = ph.object("MastheadMe", {
  fields: {
    member: ph.ref(MastheadMember, {
      description: "The caller, if they are a member of the publication.",
    }),
    publicationId: ph.OID({
      description:
        "The drive's publication, for its members. Any other in the drive isn't Masthead's.",
    }),
    mayCreate: ph.Boolean({
      required: true,
      description: "Whether the caller may create a publication of their own.",
    }),
    mayProtect: ph.Boolean({
      required: true,
      description:
        "Whether the drive isn't protected, and the caller may change that.",
    }),
    reason: ph.String({
      description:
        "Why the caller can't work here, and whom to ask. Without a drive: why they can't create a publication.",
    }),
    warning: ph.String({
      description:
        "For admins: who else can change the drive, past Masthead's rules.",
    }),
  },
});

export const MastheadFounderInput = ph.input("MastheadFounderInput", {
  fields: {
    name: ph.String({
      required: true,
      description: "The name that the other members will see.",
    }),
  },
});

export const MastheadNewPublication = ph.object("MastheadNewPublication", {
  fields: {
    driveId: ph.OID({ required: true }),
    address: ph.String({
      required: true,
      description: "For adding the drive in Connect, for all its members.",
    }),
    publicationId: ph.OID({ required: true }),
  },
});

export const MastheadDestinationInput = ph.input("MastheadDestinationInput", {
  fields: {
    channelId: ph.OID({ required: true }),
    role: ph.ref(MastheadDestinationRole, { required: true }),
    delayMinutes: ph.Int({ required: true }),
  },
});

export const MastheadPresetUse = ph.object("MastheadPresetUse", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
    disappears: ph.Boolean({
      required: true,
      description: "Whether the preset goes, too, or only loses the channel.",
    }),
  },
});

export const MastheadChannelUse = ph.object("MastheadChannelUse", {
  description: "What would change if a channel were removed.",
  fields: {
    presets: ph.list(ph.ref(MastheadPresetUse, { required: true }), {
      required: true,
    }),
    postIds: ph.list(ph.OID({ required: true }), {
      required: true,
      description:
        "The posts that go there and are neither published nor in the archive. They keep the channel, and can't go out with it.",
    }),
  },
});

export const MastheadPostStatus = ph.enum("MastheadPostStatus", {
  values: [
    "IDEA",
    "DRAFT",
    "IN_REVIEW",
    "CHANGES_REQUESTED",
    "APPROVED",
    "PUBLISHING",
    "PUBLISHED",
    "ARCHIVED",
  ],
});

export const MastheadPostChange = ph.object("MastheadPostChange", {
  description: "What a post is like after a change.",
  fields: {
    postId: ph.OID({ required: true }),
    revision: ph.Int({
      required: true,
      description:
        "`header.revision.global` on the Switchboard. A copy of the document can count more operations, so it doesn't tell what that holds.",
    }),
    changedAt: ph.DateTime({
      required: true,
      description:
        "`header.lastModifiedAtUtcIso` of the document. Once a copy has got this far, it holds what the Switchboard has signed, such as the schedule. For what the caller has signed, look in the copy for the operation with the action's id, without `error` or `deniedReason`: a copy that hasn't got the publication's groups yet refuses it for a moment, and its date is the same.",
    }),
    madeOn: ph.Int({
      required: true,
      description:
        "The `contentRevision` right before the change. If the caller had another one open, somebody has changed the text since, and theirs is still the one they have seen.",
    }),
    contentRevision: ph.Int({
      required: true,
      description:
        "The one right after the change. Goes up only when something changes that gets published.",
    }),
    status: ph.ref(MastheadPostStatus, { required: true }),
  },
});

export const MastheadSeenPlaceInput = ph.input("MastheadSeenPlaceInput", {
  description:
    "A place of a post as somebody has seen it. If anything that is given here isn't so any more, the answer is `CONFLICT`.",
  fields: {
    channelId: ph.OID({ required: true }),
    delayMinutes: ph.Int(),
    at: ph.DateTime({
      description:
        "The `at` of its delivery, once the post is going out. It changes with every change and every review that decides something.",
    }),
  },
});

export const MastheadFirstStatus = ph.enum("MastheadFirstStatus", {
  values: ["IDEA", "DRAFT"],
});

export const MastheadSlotInput = ph.input("MastheadSlotInput", {
  fields: {
    slotAt: ph.DateTime({ required: true }),
    slotId: ph.OID({ description: "The weekly slot that the time is from." }),
  },
});

export const MastheadRefusal = ph.object("MastheadRefusal", {
  fields: {
    code: ph.String({ required: true }),
    message: ph.String({ required: true }),
  },
});

export const MastheadCreatedPost = ph.object("MastheadCreatedPost", {
  fields: {
    postId: ph.OID({ required: true }),
    revision: ph.Int({ required: true }),
    changedAt: ph.DateTime({ required: true }),
    madeOn: ph.Int({ required: true, description: "As `contentRevision`." }),
    contentRevision: ph.Int({
      required: true,
      description:
        "What the post began with, also if somebody has written in it since. Saving on it then gives `CONFLICT`.",
    }),
    slotAt: ph.DateTime({ description: "The time that it has by now." }),
    slotId: ph.OID(),
    withoutSlot: ph.ref(MastheadRefusal, {
      description:
        "Why the post is there and didn't get its time, such as SLOT_TAKEN.",
    }),
  },
});

export const MastheadSeenTimesInput = ph.input("MastheadSeenTimesInput", {
  description: "Null for a post without a time.",
  fields: { a: ph.DateTime(), b: ph.DateTime() },
});

export const MastheadSlotChangeInput = ph.input("MastheadSlotChangeInput", {
  fields: {
    id: ph.OID({
      required: true,
      description:
        "Of the slot that it replaces. A new one has no posts to move: `mastheadSaveSlot` adds it.",
    }),
    weekday: ph.Int({ required: true, description: "1 is Monday." }),
    time: ph.String({
      required: true,
      description: "HH:MM in the publication's time zone.",
    }),
    label: ph.String(),
    presetId: ph.OID(),
  },
});

export const MastheadSettingsInput = ph.input("MastheadSettingsInput", {
  description: "As the arguments of `mastheadUpdateSettings`.",
  fields: {
    name: ph.String(),
    tagline: ph.String(),
    slug: ph.String(),
    language: ph.String(),
    timezone: ph.String(),
    styleGuide: ph.String(),
    takeOver: ph.Boolean(),
  },
});

export const MastheadSeenPostInput = ph.input("MastheadSeenPostInput", {
  description: "A planned post as somebody has seen it before a change.",
  fields: {
    postId: ph.OID({ required: true }),
    at: ph.DateTime({ required: true }),
    to: ph.DateTime({
      description: "Where it moves along to. Null if it can't, and stays.",
    }),
  },
});

// ── the approved version of a post, named as in the document ──────────────

export const MastheadMediaKind = ph.enum("MastheadMediaKind", {
  values: ["IMAGE", "VIDEO"],
});

export const MastheadMedia = ph.object("MastheadMedia", {
  fields: {
    id: ph.OID({ required: true }),
    ref: ph.AttachmentRef({ required: true }),
    kind: ph.ref(MastheadMediaKind, { required: true }),
    alt: ph.String({ required: true }),
    mimeType: ph.String({ required: true }),
    bytes: ph.Int({ required: true }),
    width: ph.Int(),
    height: ph.Int(),
    seconds: ph.Float(),
    aiGenerated: ph.Boolean({ required: true }),
  },
});

export const MastheadDestination = ph.object("MastheadDestination", {
  fields: {
    channelId: ph.OID({ required: true }),
    role: ph.ref(MastheadDestinationRole, { required: true }),
    text: ph.String(),
    mediaId: ph.OID(),
    withoutMedia: ph.Boolean({
      required: true,
      description: "Whether it goes without the post's cover, too.",
    }),
    delayMinutes: ph.Int({ required: true }),
  },
});

export const MastheadContributor = ph.object("MastheadContributor", {
  fields: {
    id: ph.OID({ required: true }),
    approvedBy: ph.list(ph.OID({ required: true }), { required: true }),
  },
});

export const MastheadVerdict = ph.enum("MastheadVerdict", {
  values: ["APPROVE", "REQUEST_CHANGES"],
});

export const MastheadPerson = ph.object("MastheadPerson", {
  fields: { id: ph.OID({ required: true }) },
});

const verdictFields = {
  reviewer: ph.ref(MastheadPerson, { required: true }),
  verdict: ph.ref(MastheadVerdict, { required: true }),
  comment: ph.String(),
  contentHash: ph.String({ required: true }),
  at: ph.DateTime({ required: true }),
};

export const MastheadReview = ph.object("MastheadReview", {
  fields: {
    id: ph.OID({ required: true }),
    contentRevision: ph.Int({ required: true }),
    ...verdictFields,
  },
});

export const MastheadPlaceReview = ph.object("MastheadPlaceReview", {
  fields: verdictFields,
});

const contributors = ph.list(ph.ref(MastheadContributor, { required: true }), {
  required: true,
});

export const MastheadApprovedPlace = ph.object("MastheadApprovedPlace", {
  fields: {
    channelId: ph.OID({ required: true }),
    contentHash: ph.String({ required: true }),
    approvedAt: ph.DateTime({ required: true }),
    contributors,
    reviews: ph.list(ph.ref(MastheadPlaceReview, { required: true }), {
      required: true,
    }),
  },
});

export const MastheadApprovedVersion = ph.object("MastheadApprovedVersion", {
  description:
    "All that an approval covers, as it was when it was approved last, with who wrote and approved it.",
  fields: {
    title: ph.String({ required: true }),
    slug: ph.String(),
    excerpt: ph.String({ required: true }),
    body: ph.String({ required: true }),
    tags: ph.list(ph.String({ required: true }), { required: true }),
    media: ph.list(ph.ref(MastheadMedia, { required: true }), {
      required: true,
    }),
    coverId: ph.OID(),
    destinations: ph.list(ph.ref(MastheadDestination, { required: true }), {
      required: true,
    }),
    contentRevision: ph.Int({ required: true }),
    contributors,
    reviews: ph.list(ph.ref(MastheadReview, { required: true }), {
      required: true,
    }),
    contentHash: ph.String({
      required: true,
      description: "The hash that the post's approvals name.",
    }),
    approvedAt: ph.DateTime({ required: true }),
    changedPlaces: ph.list(ph.ref(MastheadApprovedPlace, { required: true }), {
      required: true,
      description:
        "The places that were changed and approved after publishing had started. `destinations` has their text.",
    }),
  },
});

export const MastheadConnectionState = ph.enum("MastheadConnectionState", {
  values: ["DISCONNECTED", "CONNECTED", "NEEDS_RECONNECT"],
});

export const MastheadConnection = ph.object("MastheadConnection", {
  description: "How a channel is connected, as of right now.",
  fields: {
    state: ph.ref(MastheadConnectionState, { required: true }),
    account: ph.String({ description: "Whose account it posts to." }),
    readers: ph.Int({
      description:
        "For a newsletter: how many people get it. Null if that isn't known.",
    }),
    countedAt: ph.DateTime({ description: "When the readers were counted." }),
    problem: ph.String({
      description: "What is wrong, and what to do about it.",
    }),
    signIn: ph.Boolean({
      required: true,
      description:
        "Whether the person has to sign in now on the channel's own page. See mastheadStartSignIn.",
    }),
    needsKeys: ph.Boolean({
      required: true,
      description:
        "Whether only connecting again with keys helps, for example because Masthead has lost what it signs its posts with. Then a sign-in changes nothing.",
    }),
  },
});

export const MastheadFieldType = ph.enum("MastheadFieldType", {
  values: ["TEXT", "LONG_TEXT", "YES_NO", "CHOICE"],
});

export const MastheadFieldOption = ph.object("MastheadFieldOption", {
  fields: {
    label: ph.String({ required: true }),
    value: ph.String({ required: true }),
  },
});

export const MastheadField = ph.object("MastheadField", {
  fields: {
    name: ph.String({ required: true }),
    label: ph.String({ required: true }),
    description: ph.String(),
    required: ph.Boolean({ required: true }),
    secret: ph.Boolean({
      required: true,
      description: "Whether to hide what is typed. It is never shown again.",
    }),
    type: ph.ref(MastheadFieldType, { required: true }),
    options: ph.list(ph.ref(MastheadFieldOption, { required: true }), {
      required: true,
      description: "For a CHOICE.",
    }),
    defaultValue: ph.String({
      description: "What counts if the field stays empty.",
    }),
  },
});

export const MastheadConnectForm = ph.object("MastheadConnectForm", {
  fields: {
    description: ph.String({
      description: "Where the person finds what to enter.",
    }),
    redirectUri: ph.String({
      description:
        "To show above the fields, with a button to copy it: the address to register with the developer app, letter by letter. Null for other channels, and if the Switchboard doesn't know its own address.",
    }),
    signIn: ph.Boolean({
      required: true,
      description: "Whether signing in on the channel's own page comes next.",
    }),
    fields: ph.list(ph.ref(MastheadField, { required: true }), {
      required: true,
    }),
  },
});

export const MastheadFieldInput = ph.input("MastheadFieldInput", {
  fields: {
    name: ph.String({ required: true }),
    value: ph.String({
      required: true,
      description: "For YES_NO, true or false.",
    }),
  },
});

// ── what goes out ─────────────────────────────────────────────────────────

export const MastheadSiteCall = ph.object("MastheadSiteCall", {
  description: "What became of the last call to a site of one's own.",
  fields: {
    event: ph.String({
      required: true,
      description:
        "article.published, article.changed, article.removed or blog.changed.",
    }),
    at: ph.DateTime({ required: true }),
    tries: ph.Int({ required: true }),
    ok: ph.Boolean({
      description:
        "Whether the site has taken it. Null while it is tried: every hour for a day, if an article is gone.",
    }),
    problem: ph.String({ description: "Why the last try failed." }),
  },
});

export const MastheadSite = ph.object("MastheadSite", {
  description: "Where a publication's articles live.",
  fields: {
    blogAddress: ph.String({
      required: true,
      description:
        "The built-in blog. Nobody finds anything there before the first article is out.",
    }),
    feedAddress: ph.String({ required: true }),
    address: ph.String({
      description:
        "Where articles live on a site of one's own, with {slug}. Null for the built-in pages.",
    }),
    refreshUrl: ph.String({
      description: "For admins: what Masthead calls after a change.",
    }),
    hasSecret: ph.Boolean({
      description: "For admins: whether the calls are signed with a secret.",
    }),
    secret: ph.String({
      description:
        "Only in the answer that has made it. It is never shown again.",
    }),
    warning: ph.String({
      description:
        "Only in the answer that sets the address: Masthead can't open the site itself, and what that leads to.",
    }),
    lastCall: ph.ref(MastheadSiteCall, {
      description: "For editors and admins.",
    }),
  },
});

export const MastheadHeld = ph.object("MastheadHeld", {
  description: "A post that isn't published although it is due.",
  fields: {
    postId: ph.OID({ required: true }),
    reason: ph.String({
      required: true,
      description: "Why, and what to do about it.",
    }),
    since: ph.DateTime({ required: true }),
    passes: ph.Boolean({
      required: true,
      description:
        "Whether it goes out by itself once the reason is gone. Otherwise only after somebody gives it another time.",
    }),
  },
});

export const MastheadDeliveryStatus = ph.enum("MastheadDeliveryStatus", {
  values: [
    "QUEUED",
    "WAITING",
    "SENDING",
    "SENT",
    "FAILED",
    "UNCLEAR",
    "NEEDS_ACTION",
    "NEEDS_APPROVAL",
    "SKIPPED",
  ],
});

export const MastheadCopyMedia = ph.object("MastheadCopyMedia", {
  fields: {
    url: ph.String({ required: true }),
    alt: ph.String({ required: true }),
    kind: ph.ref(MastheadMediaKind, { required: true }),
    mimeType: ph.String({ required: true }),
  },
});

export const MastheadCopy = ph.object("MastheadCopy", {
  description: "What the place gets, word by word, with its link filled in.",
  fields: {
    title: ph.String({ required: true }),
    text: ph.String({ required: true }),
    html: ph.String({ required: true }),
    markdown: ph.String({ required: true }),
    excerpt: ph.String({ required: true }),
    tags: ph.list(ph.String({ required: true }), { required: true }),
    link: ph.String({
      description: "The main post's, where this points to it.",
    }),
    media: ph.list(ph.ref(MastheadCopyMedia, { required: true }), {
      required: true,
    }),
  },
});

export const MastheadDelivery = ph.object("MastheadDelivery", {
  fields: {
    channelId: ph.OID({ required: true }),
    channel: ph.String({ description: "Its name. Null if it is gone." }),
    status: ph.ref(MastheadDeliveryStatus, { required: true }),
    error: ph.String({ description: "What happened, and what to do." }),
    url: ph.String(),
    attempts: ph.Int({ required: true }),
    at: ph.DateTime({
      required: true,
      description: "Goes back as `seenAt` with a decision about it.",
    }),
    triedAt: ph.DateTime({ description: "When it was last handed over." }),
    account: ph.String({
      description: "Whose account it went to, or would go to.",
    }),
    nextTryAt: ph.DateTime({
      description: "When it goes out by itself, as far as that is known.",
    }),
    isOverdue: ph.Boolean({
      required: true,
      description:
        "Whether it has waited for the main post's link for a day, or that will never come.",
    }),
    canRetry: ph.Boolean({ required: true }),
    stillWaiting: ph.String({
      description:
        "Why it can't be sent again yet: an earlier send can still arrive. Show it, and ask again later. Null if nothing is on its way.",
    }),
    canConfirm: ph.Boolean({ required: true }),
    needsLink: ph.Boolean({
      required: true,
      description: "Whether others wait for its link, so it has to have one.",
    }),
    canSkip: ph.Boolean({ required: true }),
    where: ph.String({
      description: "The address at which to look, or to publish by hand.",
    }),
    steps: ph.list(ph.String({ required: true }), {
      required: true,
      description: "How to publish it by hand.",
    }),
    copy: ph.ref(MastheadCopy, {
      description:
        "Its text, where a person has to publish it, or to recognise it.",
    }),
  },
});

export const MastheadDeliveries = ph.object("MastheadDeliveries", {
  fields: {
    postId: ph.OID({ required: true }),
    held: ph.ref(MastheadHeld),
    deliveries: ph.list(ph.ref(MastheadDelivery, { required: true }), {
      required: true,
    }),
  },
});

export const MastheadImageState = ph.enum("MastheadImageState", {
  values: ["COPYING", "COPIED", "FAILED"],
});

export const MastheadOutsideImage = ph.object("MastheadOutsideImage", {
  description:
    "An image from another server in a post's text. Masthead's copy of it is what goes out.",
  fields: {
    address: ph.String({
      required: true,
      description: "As the text has it. Goes back with a question about it.",
    }),
    state: ph.ref(MastheadImageState, { required: true }),
    reason: ph.String({
      description:
        "Why there is no copy, or why it takes longer. Null if all is well.",
    }),
    copiedAt: ph.DateTime({
      description: "An approval counts only if it comes after that.",
    }),
    mimeType: ph.String(),
    size: ph.Int({ description: "In bytes." }),
    width: ph.Int(),
    height: ph.Int(),
  },
});

export const MastheadImageFile = ph.object("MastheadImageFile", {
  fields: {
    mimeType: ph.String({ required: true }),
    size: ph.Int({ required: true, description: "In bytes." }),
    data: ph.String({ required: true, description: "In base64." }),
  },
});

// ── what the page shows ───────────────────────────────────────────────────

export const MastheadRoomAiKey = ph.enum("MastheadRoomAiKey", {
  values: ["SWITCHBOARD", "PUBLICATION"],
});

export const MastheadRoomAiUse = ph.object("MastheadRoomAiUse", {
  description: "The model that a publication uses for something.",
  fields: {
    model: ph.String({ required: true, description: "Its name." }),
    mayKeep: ph.Boolean({
      required: true,
      description: "Whether a provider of it may keep requests for a while.",
    }),
    privacy: ph.String({ required: true }),
    problem: ph.String({
      description: "Why it can't be used now, and what to do.",
    }),
  },
});

export const MastheadRoomAi = ph.object("MastheadRoomAi", {
  fields: {
    key: ph.ref(MastheadRoomAiKey, {
      description: "Whose key it runs on. Without one there is no AI.",
    }),
    missing: ph.String({ description: "What to do so that there is AI." }),
    ownKeyMissing: ph.String({
      description: "Why the publication can't keep a key of its own.",
    }),
    text: ph.ref(MastheadRoomAiUse, {
      description: "Null if the caller's role may not use it.",
    }),
    image: ph.ref(MastheadRoomAiUse),
    video: ph.ref(MastheadRoomAiUse),
    videosLostOnNewKey: ph.Int({ description: "For admins." }),
    videosLostOnKeyRemoval: ph.Int({ description: "For admins." }),
  },
});

export const MastheadRoomAround = ph.object("MastheadRoomAround", {
  description: "What isn't in the publication's documents.",
  fields: {
    ai: ph.ref(MastheadRoomAi, { required: true }),
    workflowsMissing: ph.String({
      description:
        "Why no channel with a service behind it works, and what to do about it.",
    }),
    rolesByMastheadOnly: ph.Boolean({
      required: true,
      description:
        "Whether only Masthead checks the roles, because the Switchboard's reactor doesn't enforce policies.",
    }),
    workflowsNearby: ph.Boolean({
      required: true,
      description:
        "Whether others can create workflows on this Switchboard. Those can read every draft. False if whoever runs it vouches with `MASTHEAD_TEAM_ONLY=true` that all of them may.",
    }),
    driveAddress: ph.String({
      description: "Where Connect gets the publication from.",
    }),
    blogAddress: ph.String({
      description:
        "Where readers find the blog. With a site of the publication's own, that one, with {slug} for the article's part.",
    }),
    warning: ph.String({
      description:
        "For admins: who else can change the drive, past Masthead's rules.",
    }),
  },
});

export const MastheadRules = ph.object("MastheadRules", {
  description: "What a review names as its `rules`.",
  fields: {
    requiredApprovals: ph.Int({ required: true }),
    allowSelfApproval: ph.Boolean({ required: true }),
    reviewers: ph.list(ph.OID({ required: true }), { required: true }),
  },
});

export const MastheadRoomPublication = ph.object("MastheadRoomPublication", {
  fields: {
    id: ph.OID({ required: true }),
    revision: ph.Int({ required: true }),
    state: hostScalars.JSONObject({
      required: true,
      description:
        "The state of the publication's document. Settings of a channel that only admins need are left out for others.",
    }),
    rules: ph.ref(MastheadRules, { required: true }),
  },
});

export const MastheadOutState = ph.enum("MastheadOutState", {
  values: ["SENT", "SENDING", "UNCLEAR"],
});

export const MastheadMayBeOut = ph.object("MastheadMayBeOut", {
  description: "A place where a post is out, or may be.",
  fields: {
    channelId: ph.OID({ required: true }),
    state: ph.ref(MastheadOutState, {
      required: true,
      description:
        "`SENT`: it is there, in this version or an earlier one. `SENDING`: there is no answer yet. `UNCLEAR`: nobody knows whether it arrived.",
    }),
    at: ph.DateTime({
      description: "When it was sent, as far as that is known.",
    }),
    url: ph.String(),
  },
});

export const MastheadRoomPost = ph.object("MastheadRoomPost", {
  description: "A post. All of it belongs to the same revision.",
  fields: {
    id: ph.OID({ required: true }),
    revision: ph.Int({
      required: true,
      description:
        "Goes up with everything that happens to the post, and never back. The answers to changes have the same one.",
    }),
    changedAt: ph.DateTime({ required: true }),
    state: hostScalars.JSONObject({
      required: true,
      description: "The state of the post's document.",
    }),
    approved: hostScalars.JSONObject({
      description:
        "The version that was approved last, as `mastheadApproved` gives it.",
    }),
    authors: hostScalars.JSONObject({
      required: true,
      description:
        "Whose words these are, as `Authors` in `lib/authors.ts`, from the post's whole history.",
    }),
    changedBy: ph.OID({
      description:
        "Who last changed something that an approval covers, or the brief.",
    }),
    outside: ph.list(hostScalars.JSONObject({ required: true }), {
      required: true,
      description:
        "The images from other servers in its texts: `{ url, state, why }`. They can change without a new `revision`.",
    }),
    mayBeOut: ph.list(ph.ref(MastheadMayBeOut, { required: true }), {
      required: true,
      description:
        "Where it may be out already, whatever its document says: also of a draft that was published before. It can change without a new `revision`. Whoever approves has to see it.",
    }),
  },
});

export const MastheadPresence = ph.object("MastheadPresence", {
  description: "Somebody else who has a post open.",
  fields: {
    postId: ph.OID({ required: true }),
    personId: ph.OID({ required: true }),
    isWriting: ph.Boolean({ required: true }),
  },
});

export const MastheadRoom = ph.object("MastheadRoom", {
  description:
    "A publication as its members see it, or what has changed in it. All of it was so at one moment.",
  fields: {
    mark: ph.String({
      required: true,
      description: "Goes back as `since` with the next question.",
    }),
    isAll: ph.Boolean({
      required: true,
      description:
        "Whether this is everything, and not only what has changed. Then nothing of before counts any more.",
    }),
    time: ph.DateTime({ required: true, description: "The server's." }),
    from: ph.DateTime({
      description:
        "Posts that were out, or put away, and rest since before then may be missing, and only those. Null if none are.",
    }),
    me: ph.ref(MastheadMember, { required: true }),
    publication: ph.ref(MastheadRoomPublication, {
      description: "Null if it hasn't changed.",
    }),
    around: ph.ref(MastheadRoomAround, {
      description: "Null if it hasn't changed.",
    }),
    posts: ph.list(ph.ref(MastheadRoomPost, { required: true }), {
      required: true,
      description: "Those that are new or have changed.",
    }),
    gone: ph.list(ph.OID({ required: true }), {
      required: true,
      description: "The posts that aren't there any more.",
    }),
    here: ph.list(ph.ref(MastheadPresence, { required: true }), {
      required: true,
    }),
  },
});

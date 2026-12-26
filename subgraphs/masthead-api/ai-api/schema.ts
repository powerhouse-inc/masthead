/** The types of the AI calls. Their fields are described in `docs/ai-api.md`. */
import { ph } from "document-model";

const text = () => ph.String({ required: true });
const texts = () => ph.list(text(), { required: true });
const flag = () => ph.Boolean({ required: true });
const amount = () => ph.Float({ required: true });
const whole = () => ph.Int({ required: true });

export const MastheadAiKind = ph.enum("MastheadAiKind", {
  values: ["TEXT", "IMAGE", "VIDEO"],
});
export const MastheadAiKey = ph.enum("MastheadAiKey", {
  values: ["OWN", "SERVER"],
});

export const MastheadAiModel = ph.object("MastheadAiModel", {
  fields: {
    model: text(),
    privacy: ph.String(),
    privacySource: ph.String(),
    providerMayKeep: ph.Boolean(),
    problem: ph.String(),
    aspectRatios: ph.list(text()),
    resolutions: ph.list(text()),
    seconds: ph.list(whole()),
    audioChoice: ph.Boolean(),
    takesImage: ph.Boolean(),
  },
});

export const MastheadAi = ph.object("MastheadAi", {
  fields: {
    available: flag(),
    key: ph.ref(MastheadAiKey),
    ownKeySet: flag(),
    canSaveOwnKey: flag(),
    missing: texts(),
    text: ph.ref(MastheadAiModel),
    image: ph.ref(MastheadAiModel),
    video: ph.ref(MastheadAiModel),
    videosLostOnNewKey: ph.Int(),
    videosLostOnKeyRemoval: ph.Int(),
  },
});

export const MastheadAiImagePrompt = ph.object("MastheadAiImagePrompt", {
  fields: { prompt: text(), notes: texts() },
});

export const MastheadAiIdea = ph.object("MastheadAiIdea", {
  fields: { title: text(), brief: text(), newLinks: texts() },
});
export const MastheadAiIdeas = ph.object("MastheadAiIdeas", {
  fields: {
    ideas: ph.list(ph.ref(MastheadAiIdea, { required: true }), {
      required: true,
    }),
    notes: texts(),
  },
});

export const MastheadAiDraft = ph.object("MastheadAiDraft", {
  fields: {
    title: text(),
    text: text(),
    excerpt: text(),
    tags: texts(),
    gaps: texts(),
    newLinks: texts(),
    notes: texts(),
  },
});

export const MastheadAiRewrite = ph.object("MastheadAiRewrite", {
  fields: { text: text(), gaps: texts(), newLinks: texts(), notes: texts() },
});

export const MastheadAiTeaser = ph.object("MastheadAiTeaser", {
  fields: {
    channelId: ph.OID({ required: true }),
    text: text(),
    gaps: texts(),
    newLinks: texts(),
  },
});
export const MastheadAiTeasers = ph.object("MastheadAiTeasers", {
  fields: {
    teasers: ph.list(ph.ref(MastheadAiTeaser, { required: true }), {
      required: true,
    }),
    notes: texts(),
  },
});

export const MastheadAiRemark = ph.object("MastheadAiRemark", {
  fields: { quote: text(), remark: text() },
});
export const MastheadAiCheck = ph.object("MastheadAiCheck", {
  fields: {
    remarks: ph.list(ph.ref(MastheadAiRemark, { required: true }), {
      required: true,
    }),
    notes: texts(),
  },
});

export const MastheadAiImage = ph.object("MastheadAiImage", {
  fields: {
    ref: text(),
    mimeType: text(),
    bytes: whole(),
    width: ph.Int(),
    height: ph.Int(),
  },
});
export const MastheadAiImages = ph.object("MastheadAiImages", {
  fields: {
    images: ph.list(ph.ref(MastheadAiImage, { required: true }), {
      required: true,
    }),
    prompt: text(),
    problem: ph.String(),
    notes: texts(),
  },
});

export const MastheadAiVideoState = ph.enum("MastheadAiVideoState", {
  values: ["RUNNING", "READY", "FAILED", "UNCLEAR"],
});
export const MastheadAiVideoFile = ph.object("MastheadAiVideoFile", {
  fields: { ref: text(), mimeType: text(), bytes: whole(), seconds: whole() },
});
export const MastheadAiVideo = ph.object("MastheadAiVideo", {
  fields: {
    id: ph.OID({ required: true }),
    postId: ph.OID({ required: true }),
    state: ph.ref(MastheadAiVideoState, { required: true }),
    message: ph.String(),
    file: ph.ref(MastheadAiVideoFile),
    createdAt: text(),
  },
});

export const MastheadAiRequestState = ph.enum("MastheadAiRequestState", {
  values: ["RUNNING", "DONE", "FAILED", "UNKNOWN"],
});
export const MastheadAiAnswer = ph.object("MastheadAiAnswer", {
  fields: {
    state: ph.ref(MastheadAiRequestState, { required: true }),
    action: ph.String(),
    code: ph.String(),
    error: ph.String(),
    ideas: ph.ref(MastheadAiIdeas),
    draft: ph.ref(MastheadAiDraft),
    rewrite: ph.ref(MastheadAiRewrite),
    teasers: ph.ref(MastheadAiTeasers),
    check: ph.ref(MastheadAiCheck),
    imagePrompt: ph.ref(MastheadAiImagePrompt),
    images: ph.ref(MastheadAiImages),
    video: ph.ref(MastheadAiVideo),
  },
});

export const MastheadAiFile = ph.object("MastheadAiFile", {
  fields: {
    mimeType: text(),
    size: whole(),
    offset: whole(),
    data: text(),
    next: ph.Int(),
  },
});

export const MastheadAiPlan = ph.object("MastheadAiPlan", {
  fields: {
    model: text(),
    maxUsd: amount(),
    usualUsd: ph.Float(),
    limitUsd: amount(),
    leftUsd: amount(),
    serverLimitReached: flag(),
    fits: flag(),
    characters: ph.Int(),
    aspectRatio: ph.String(),
    resolution: ph.String(),
    seconds: ph.Int(),
    audio: ph.Boolean(),
    note: text(),
    keyNote: ph.String(),
  },
});

export const MastheadAiOffer = ph.object("MastheadAiOffer", {
  fields: {
    id: text(),
    name: text(),
    maxUsd: ph.Float(),
    priceFor: text(),
    privacy: text(),
    privacySource: ph.String(),
    providerMayKeep: flag(),
    isDefault: flag(),
    isChosen: flag(),
  },
});

export const MastheadAiFailedVideo = ph.object("MastheadAiFailedVideo", {
  fields: {
    reservationId: ph.OID({ required: true }),
    postId: ph.OID({ required: true }),
    countedUsd: amount(),
    correctedUsd: ph.Float(),
    createdAt: text(),
  },
});
export const MastheadAiBudget = ph.object("MastheadAiBudget", {
  fields: {
    month: text(),
    usedUsd: amount(),
    reservedUsd: amount(),
    limitUsd: amount(),
    leftUsd: amount(),
    serverLimitReached: flag(),
    failedVideos: ph.list(ph.ref(MastheadAiFailedVideo, { required: true }), {
      required: true,
    }),
  },
});

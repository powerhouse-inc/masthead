/**
 * The most that a video can cost, from the prices in OpenRouter's list. Their
 * names say what they are for, as in `cents_per_video_output_second_720p` or
 * `duration_seconds_with_audio_4k`. A name that isn't understood means that
 * the price can't be worked out, and then the model isn't offered.
 */

/**
 * "Some providers also bill a minimum duration that isn't listed in
 * `pricing_skus`, so a job shorter than that minimum is charged as if it ran
 * for the minimum." So the highest price is for this many seconds at least,
 * and videos under 4 seconds aren't offered.
 * https://openrouter.ai/docs/api_reference/videos#how-video-is-priced, read on
 * 2026-12-25
 */
const LEAST_BILLED_SECONDS = 5;

export interface VideoOptions {
  seconds: number;
  resolution: string;
  aspectRatio: string;
  /** With sound, unless this is false. */
  audio?: boolean;
  /** Whether it starts with an image. */
  firstFrame?: boolean;
}

interface Price {
  per: "second" | "token" | "image" | "video";
  usd: number;
  /** Such as `720p`, in lower case. */
  resolution?: string;
  audio?: boolean;
  /** Only for a video that is made after an image. */
  forImages: boolean;
}

/** For videos that are made from a video, which none of ours are. */
const FROM_VIDEO =
  /video_input|input_video|video_continuation|with_video_input/;

/** Null for a price that never applies here, undefined for an unknown one. */
function read(name: string, given: string): Price | null | undefined {
  if (FROM_VIDEO.test(name)) return null;
  const amount = Number(given);
  if (given.trim() === "" || !Number.isFinite(amount) || amount < 0) {
    return undefined;
  }
  const usd = name.includes("cents") ? amount / 100 : amount;
  const resolution = /_(\d{3,4}p|\d+k)(?=_|$)/i.exec(name)?.[1].toLowerCase();
  const audio = name.includes("without_audio")
    ? false
    : name.includes("with_audio") || undefined;
  const forImages = name.includes("reference") || name.includes("image");
  const more = { usd, resolution, audio, forImages };
  if (name === "minimum_cents_per_generation") return { per: "video", ...more };
  if (/megapixel/.test(name)) return undefined;
  if (/image_input|(reference|input)_images/.test(name)) {
    return { per: "image", ...more };
  }
  if (/^video_tokens(_|$)/.test(name)) return { per: "token", ...more };
  if (/(^|_)seconds?(_|$)/.test(name)) return { per: "second", ...more };
  return undefined;
}

const ratioOf = (shape: string, by: ":" | "x") => {
  const [width, height] = shape.split(by).map(Number);
  return width / height;
};

/** How many pixels a picture has, for each shape or for this one. */
function pixelsOf(
  sizes: readonly string[],
  resolution: string,
  aspectRatio?: string,
): number | null {
  const lines = /^(\d+)(p|k)$/i.exec(resolution);
  if (!lines) return null;
  const height =
    lines[2].toLowerCase() === "p"
      ? Number(lines[1])
      : Number(lines[1]) === 2
        ? 1_440
        : Number(lines[1]) * 540;
  const usual = (height * height * 16) / 9;
  // A name such as 720p is about as many pixels in every shape.
  const nearest = new Map<string, number>();
  for (const size of sizes) {
    const [width, high] = size.split("x").map(Number);
    const ratio = (width / high).toFixed(1);
    const pixels = width * high;
    const best = nearest.get(ratio);
    const isNearer =
      best === undefined ||
      Math.abs(Math.log(pixels / usual)) < Math.abs(Math.log(best / usual));
    if (isNearer) nearest.set(ratio, pixels);
  }
  const wanted = aspectRatio && ratioOf(aspectRatio, ":");
  const found = [...nearest.entries()]
    .filter(([ratio]) => !wanted || Math.abs(Number(ratio) - wanted) <= 0.06)
    .map(([, pixels]) => pixels);
  return found.length > 0 ? Math.max(...found) : null;
}

/**
 * OpenRouter says of its models that are paid by the token: "The number of
 * tokens is given by (height of output video * width of output video *
 * duration * 24) / 1024". Providers add a frame and round sizes, so the
 * highest price has some room on top.
 */
const tokensOf = (pixels: number, seconds: number, withRoom: boolean) =>
  withRoom
    ? Math.ceil(((pixels * (seconds * 24 + 1)) / 1024) * 1.05)
    : (pixels * seconds * 24) / 1024;

export function videoPrice(
  skus: Readonly<Record<string, string>>,
  sizes: readonly string[],
  options: VideoOptions,
  { withRoom = true } = {},
): number | null {
  const { aspectRatio, audio = true, firstFrame = false } = options;
  const seconds = withRoom
    ? Math.max(options.seconds, LEAST_BILLED_SECONDS)
    : options.seconds;
  const resolution = options.resolution.toLowerCase();
  const all = Object.entries(skus).map(([name, usd]) => read(name, usd));
  if (all.includes(undefined)) return null;
  const known = all.filter((price) => price != null);

  /** The dearest of the prices that may apply, or null if there is none. */
  const dearest = (per: Price["per"]) => {
    let found = known.filter(
      (price) => price.per === per && (firstFrame || !price.forImages),
    );
    // A price without a resolution is for those that have none of their own.
    const exact = found.filter((price) => price.resolution === resolution);
    found =
      exact.length > 0 ? exact : found.filter((price) => !price.resolution);
    const fitting = found.filter((price) => price.audio !== !audio);
    if (fitting.length > 0) found = fitting;
    return found.length > 0 ? Math.max(...found.map(({ usd }) => usd)) : null;
  };

  const second = dearest("second");
  const token = dearest("token");
  let usd = second === null ? 0 : second * seconds;
  if (token !== null) {
    // With a first frame, some models take its shape instead of the one given.
    const pixels = pixelsOf(
      sizes,
      resolution,
      firstFrame ? undefined : aspectRatio,
    );
    if (pixels === null) return null;
    usd = Math.max(usd, token * tokensOf(pixels, seconds, withRoom));
  }
  if (second === null && token === null) return null;
  if (firstFrame) usd += dearest("image") ?? 0;
  return Math.max(usd, dearest("video") ?? 0);
}

/**
 * The app's typeface, Special Gothic, in three widths. The files ship with the
 * package and load when somebody opens the app. The stylesheet can't name them:
 * it reaches Connect on its own, without files beside it.
 */
const FACES: [family: string, url: URL, descriptors?: FontFaceDescriptors][] = [
  [
    "Special Gothic Expanded One",
    new URL("./fonts/special-gothic-expanded-one.woff2", import.meta.url),
  ],
  [
    "Special Gothic Condensed One",
    new URL("./fonts/special-gothic-condensed-one.woff2", import.meta.url),
  ],
  [
    "Special Gothic",
    new URL("./fonts/special-gothic-text.woff2", import.meta.url),
    { weight: "400 700", stretch: "75% 100%" },
  ],
];

let loading: Promise<unknown> | undefined;

/** Loads them once. Until then, and if it fails, the system's fonts show. */
export function loadFonts(): Promise<unknown> {
  loading ??= Promise.allSettled(
    FACES.map(([family, url, descriptors]) => {
      const face = new FontFace(family, `url("${url.href}") format("woff2")`, {
        display: "swap",
        ...descriptors,
      });
      document.fonts.add(face);
      return face.load();
    }),
  );
  return loading;
}

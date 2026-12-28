/** Images for the pretended AI, in the manner of the sample's own. */

const BLUE = "#8cd3f7";
const RED = "#e2321f";

const SCENES: ((width: number, height: number) => string)[] = [
  // A lamp over a bench.
  (w, h) =>
    `<rect width="${w}" height="${h}" fill="${BLUE}"/>
     <path d="M${w * 0.5} 0V${h * 0.24}" stroke="#000" stroke-width="10"/>
     <path d="M${w * 0.36} ${h * 0.42}L${w * 0.44} ${h * 0.24}H${w * 0.56}L${w * 0.64} ${h * 0.42}Z" fill="#000"/>
     <path d="M${w * 0.36} ${h * 0.42}L${w * 0.16} ${h * 0.8}H${w * 0.84}L${w * 0.64} ${h * 0.42}Z" fill="#fff"/>
     <rect y="${h * 0.8}" width="${w}" height="${h * 0.2}" fill="#000"/>
     <circle cx="${w * 0.5}" cy="${h * 0.7}" r="${h * 0.1}" fill="${RED}"/>`,
  // Three drawers, one of them open.
  (w, h) =>
    `<rect width="${w}" height="${h}" fill="#000"/>
     ${[0.12, 0.4, 0.68]
       .map(
         (top, at) =>
           `<rect x="${w * (at === 1 ? 0.12 : 0.2)}" y="${h * top}" width="${w * (at === 1 ? 0.76 : 0.6)}" height="${h * 0.22}" fill="${at === 1 ? "#fff" : BLUE}" rx="8"/>
            <circle cx="${w * 0.5}" cy="${h * (top + 0.11)}" r="${h * 0.035}" fill="${at === 1 ? RED : "#000"}"/>`,
       )
       .join("")}`,
  // A needle and its thread.
  (w, h) =>
    `<rect width="${w}" height="${h}" fill="#fff"/>
     <circle cx="${w * 0.7}" cy="${h * 0.34}" r="${h * 0.22}" fill="${BLUE}"/>
     <path d="M${w * 0.14} ${h * 0.86}L${w * 0.72} ${h * 0.3}" stroke="#000" stroke-width="16" stroke-linecap="round"/>
     <path d="M${w * 0.7} ${h * 0.33}C${w * 0.95} ${h * 0.5} ${w * 0.5} ${h * 0.66} ${w * 0.82} ${h * 0.84}" fill="none" stroke="${RED}" stroke-width="9"/>`,
  // Two hands of a clock.
  (w, h) =>
    `<rect width="${w}" height="${h}" fill="${RED}"/>
     <circle cx="${w * 0.5}" cy="${h * 0.5}" r="${Math.min(w, h) * 0.36}" fill="#fff"/>
     <path d="M${w * 0.5} ${h * 0.5}V${h * 0.24}M${w * 0.5} ${h * 0.5}L${w * 0.5 + h * 0.16} ${h * 0.6}" stroke="#000" stroke-width="18" stroke-linecap="round"/>
     <circle cx="${w * 0.5}" cy="${h * 0.5}" r="16" fill="#000"/>`,
];

const LONG_SIDE = 1200;

/** One of them, in this shape. The number says which. */
export function drawing(number: number, shape: string) {
  const [across, down] = shape.split(":").map(Number);
  const scale = LONG_SIDE / Math.max(across, down);
  const width = Math.round(across * scale);
  const height = Math.round(down * scale);
  const scene = SCENES[number % SCENES.length](width, height);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${scene}</svg>`;
  const file = new File([svg], "made.svg", { type: "image/svg+xml" });
  return { file, width, height };
}

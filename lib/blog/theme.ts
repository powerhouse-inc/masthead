/**
 * The look of the built-in pages, all in the page. The app's world, calm enough
 * to read: the light blue band of its run sheet with the black line under it,
 * its heavy headlines, and ink for everything that is published.
 */
import { HEAD_FONT, NAME_FONT, UNICODE_RANGE } from "./fonts.js";

const face = (family: string, data: string) =>
  `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${data}) format("woff2");font-weight:100 900;font-display:block;unicode-range:${UNICODE_RANGE}}`;

const LIGHT =
  "--paper:#fff;--wash:#ebf6fd;--rule:#bfe1f3;--slab:#8cd3f7;--ink:#000;--soft:#46565f;--line:#2793c7;--mark:#8cd3f7";
const DARK =
  "--paper:#0f1f29;--wash:#172d3a;--rule:#2b4a5b;--slab:#4ba6d6;--ink:#fff;--soft:#abc0cb;--line:#5aa9ce;--mark:#2f7ba3";

export const STYLE = `${face("Masthead Head", HEAD_FONT)}${face("Masthead Name", NAME_FONT)}
:root{color-scheme:light dark;${LIGHT};--head:"Masthead Head","Roboto Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif;--text:"Franklin Gothic Book","Helvetica Neue",Helvetica,Arial,sans-serif;--edge:clamp(20px,5vw,40px);--column:37rem;--wide:56rem}
@media (prefers-color-scheme:dark){:root{${DARK}}}
*{box-sizing:border-box}
html{background:var(--paper);-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:400 1.1875rem/1.6 var(--text);overflow-wrap:break-word;min-height:100vh;display:flex;flex-direction:column}
h1,h2,h3,h4,h5,h6,p,figure,ol,ul,blockquote,pre,table{margin:0}
a{color:inherit;text-decoration-color:var(--line);text-decoration-thickness:1.5px;text-underline-offset:.18em}
a:hover{text-decoration-color:currentColor;text-decoration-thickness:2px}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
::selection{background:var(--mark)}
img,video{display:block;max-width:100%;height:auto;background:var(--wash);border-radius:3px}
h1,h2,h3,h4,h5,h6{font-family:var(--head);font-weight:700;line-height:1.08;text-wrap:balance;overflow-wrap:anywhere;hyphens:auto;hyphenate-limit-chars:14}
.skip{position:absolute;inset-inline-start:8px;top:-80px;background:#000;color:#fff;padding:8px 16px;border-radius:999px}
.skip:focus{top:8px}
.wrap{width:100%;max-width:calc(var(--wide) + 2 * var(--edge));margin-inline:auto;padding-inline:var(--edge)}
.column{max-width:calc(var(--column) + 2 * var(--edge))}

.band{background:var(--slab);color:#000;border-bottom:10px solid #000}
.band :focus-visible{outline-color:#000}
.band a{text-decoration-color:transparent}
.band a:hover{text-decoration-color:#000}
.name{font-family:"Masthead Name","Arial Black",var(--text);font-weight:700;line-height:1.05;letter-spacing:-.02em;overflow-wrap:anywhere}
.front{padding-block:clamp(36px,8vw,88px) clamp(20px,3vw,32px)}
.front .name{font-size:clamp(2.25rem,7.5vw,4.75rem);text-wrap:balance;hyphens:auto}
.front .name.long{font-size:clamp(1.5rem,6.4vw,3.5rem)}
.tagline{margin-top:14px;font-size:clamp(1.125rem,2.2vw,1.375rem);line-height:1.4;max-width:var(--column);text-wrap:pretty}
.slim{padding-block:14px 12px}
.slim .name{font-size:1.25rem}

main{flex:1;padding-block:clamp(32px,6vw,64px) 80px}
.title{font-size:clamp(2.5rem,6.5vw,4.25rem);line-height:1.02}
.title.long{font-size:clamp(2rem,4.5vw,3rem);line-height:1.08}
.standfirst{margin-top:20px;font-size:clamp(1.25rem,2.4vw,1.5rem);line-height:1.45;color:var(--soft);text-wrap:pretty}
.byline{display:flex;flex-wrap:wrap;column-gap:24px;margin-top:24px;padding-top:14px;border-top:3px solid var(--ink);font-size:1rem}
.byline time,.when,.by{color:var(--soft)}
.cover{margin-top:40px}
.cover img{width:100%;max-height:80vh;object-fit:cover}
.cover video{width:100%;max-height:80vh}

.prose{margin-top:40px}
.prose>*+*,.prose li>*+*,.prose blockquote>*+*{margin-top:1.15em}
.prose :is(p,li,h2,h3,h4,h5,h6,th,td){unicode-bidi:plaintext}
.prose :is(h2,h3,h4,h5,h6){margin-top:1.7em}
.prose :is(h2,h3,h4,h5,h6)+*{margin-top:.6em}
.prose>:first-child{margin-top:0}
.prose h2{font-size:2.125rem}
.prose h3{font-size:1.625rem}
.prose :is(h4,h5,h6){font-size:1.3125rem}
.prose :is(ul,ol){padding-inline-start:1.4em}
.prose li{text-align:-webkit-match-parent;text-align:match-parent}
.prose li+li{margin-top:.35em}
.prose li::marker{color:var(--soft)}
.prose blockquote{padding-inline-start:22px;border-inline-start:6px solid var(--slab);font-size:1.125em}
.prose hr{border:0;height:6px;width:96px;background:var(--ink);margin-block:2.4em}
.prose img{margin-block:.4em}
code{font-family:ui-monospace,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace;font-size:.84em;background:var(--wash);border-radius:3px;padding:.1em .3em;unicode-bidi:isolate;direction:ltr}
pre{direction:ltr;text-align:left;overflow-x:auto;background:var(--wash);border-radius:3px;padding:16px 18px;line-height:1.5;tab-size:2}
pre code{background:none;padding:0;overflow-wrap:normal}
.scroll{overflow-x:auto}
table{border-collapse:collapse;min-width:100%;font-size:1rem;line-height:1.4;font-variant-numeric:tabular-nums}
th,td{padding:8px 16px 8px 0;padding-inline:0 16px;text-align:start;vertical-align:top;border-bottom:1px solid var(--rule);overflow-wrap:normal}
th{border-bottom:3px solid var(--ink);vertical-align:bottom}

.chips{display:flex;flex-wrap:wrap;gap:8px;padding:0;list-style:none;font-size:.9375rem}
.chips a{display:block;padding:5px 14px;border:1.5px solid var(--ink);border-radius:999px;text-decoration:none;line-height:1.3}
.chips a:hover{background:var(--wash)}
.chips li,.byline>*{min-width:0;max-width:100%}
.chips a,.byline{overflow-wrap:anywhere}
.prose+.chips{margin-top:48px}
.topics{margin-bottom:48px}

.entry{display:grid;grid-template-columns:11rem minmax(0,1fr) auto;column-gap:24px;padding-block:32px;border-top:1px solid var(--rule)}
.entry:first-of-type,.lead+.entry{border-top:3px solid var(--ink)}
.entry h2{font-size:clamp(1.75rem,3.2vw,2.25rem)}
.entry h2 a,.lead h2 a{text-decoration-color:transparent}
.entry h2 a:hover,.lead h2 a:hover{text-decoration-color:var(--line)}
.when{font-size:1rem;padding-top:.15em}
.summary{margin-top:10px;max-width:var(--column);text-wrap:pretty}
.by{margin-top:8px;font-size:1rem}
.thumb{grid-column:3;grid-row:1;width:148px;height:111px;object-fit:cover;font-size:.75rem;line-height:1.3;overflow:hidden}
.lead{padding-bottom:56px}
.lead img{width:100%;max-height:min(30rem,48vh);object-fit:cover;margin-bottom:28px}
.lead h2{font-size:clamp(2.5rem,6.5vw,4.25rem);line-height:1.02;max-width:20em}
.lead h2.long{font-size:clamp(2rem,4.5vw,3rem);line-height:1.08;max-width:26em}
.lead .summary{font-size:1.375rem;line-height:1.45;margin-top:18px}
.lead .by{display:flex;flex-wrap:wrap;column-gap:24px;margin-top:16px}
.heading{font-size:clamp(2.25rem,5vw,3.5rem);margin-bottom:36px}
.empty{padding-top:24px;border-top:3px solid var(--ink);font-size:1.375rem}
.pages{display:flex;flex-wrap:wrap;justify-content:space-between;gap:16px;padding-top:28px;border-top:3px solid var(--ink)}
.pages a:only-child{margin-inline-start:auto}
.pages a[rel=first]:only-child{margin-inline-start:0}

footer{padding-block:28px 40px;background:var(--wash);font-size:1rem}
footer .wrap{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 28px}
footer .name{font-size:1rem;margin-inline-end:auto}

@media (min-width:54rem){
.lead.covered{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);grid-template-rows:auto auto 1fr;column-gap:32px;align-items:start}
.lead.covered>*{grid-column:1}
.lead.covered img{grid-column:2;grid-row:1/span 3;aspect-ratio:4/3;max-height:none;margin:0}
.lead.covered h2{font-size:clamp(2.25rem,4.4vw,3.25rem)}
.lead.covered h2.long{font-size:2.25rem;line-height:1.1}
.lead.covered .summary{font-size:1.1875rem}
}
@media (max-width:40rem){
body{font-size:1.125rem}
footer .name{flex-basis:100%}
.entry{grid-template-columns:minmax(0,1fr) auto;column-gap:16px}
.when{grid-column:1/-1;margin-bottom:8px}
.entry>div{grid-column:1}
.thumb{grid-column:2;grid-row:2;width:84px;height:84px}
.prose h2{font-size:1.75rem}
.prose h3{font-size:1.4375rem}
}
@media print{
:root{color-scheme:light;${LIGHT}}
body{font-size:11pt;display:block;min-height:0}
.wrap{max-width:none;padding-inline:0}
.band{background:none;border-bottom:3pt solid #000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.front{padding-block:0 12pt}
.front .name{font-size:28pt}
main{padding-block:18pt}
.skip,.chips,.pages,footer{display:none}
pre{white-space:pre-wrap;border:1px solid #999}
.scroll{overflow:visible}
.prose a[href^="http"]::after{content:" (" attr(href) ")";font-size:.85em;overflow-wrap:anywhere}
h1,h2,h3{break-after:avoid}
img,pre,blockquote,tr,.entry{break-inside:avoid}
.lead.covered{display:block}
.cover img,.lead img{width:auto;max-height:9cm}
}
`;

/** A blue page with the black line under it, in the page itself. */
export const ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' fill='%238cd3f7'/%3E%3Cpath d='M0 24h32v8H0z'/%3E%3C/svg%3E";

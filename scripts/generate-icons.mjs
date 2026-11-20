/**
 * Renders the app icons (PWA manifest, Apple touch icon, favicon) from the Orbit mark
 * into public/icons. Re-run after changing the mark or colours:
 *
 *   node scripts/generate-icons.mjs
 *
 * Uses `sharp`, which Next.js already installs for image optimisation.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const out = path.join(process.cwd(), "public", "icons");
await mkdir(out, { recursive: true });

const BG = "#0d0d14"; // dark theme background (matches viewport themeColor)
const ACCENT = "#9b8cff"; // violet-indigo accent, close to --primary in dark mode

/** The mark from src/components/logo.tsx, scaled into a square with `pad` (0–1) margin. */
function svg({ size, pad, rounded }) {
  const inner = size * (1 - pad * 2);
  const offset = size * pad;
  const scale = inner / 32;
  const radius = rounded ? size * 0.22 : 0;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${radius}" fill="${BG}"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})" fill="none">
    <ellipse cx="16" cy="16" rx="13" ry="6" transform="rotate(-28 16 16)" stroke="${ACCENT}" stroke-opacity="0.5" stroke-width="1.6"/>
    <circle cx="16" cy="16" r="5" fill="${ACCENT}"/>
    <circle cx="26.6" cy="9.4" r="2.2" fill="${ACCENT}"/>
  </g>
</svg>`);
}

const icons = [
  // "any" icons: rounded tile, small margin.
  { file: "icon-192.png", size: 192, pad: 0.12, rounded: true },
  { file: "icon-512.png", size: 512, pad: 0.12, rounded: true },
  // Maskable: full-bleed background, mark inside the 80% safe zone (Android crops to shapes).
  { file: "maskable-512.png", size: 512, pad: 0.24, rounded: false },
  // iOS adds its own rounding.
  { file: "apple-touch-icon.png", size: 180, pad: 0.16, rounded: false },
  { file: "favicon-32.png", size: 32, pad: 0.04, rounded: true },
];

for (const icon of icons) {
  await sharp(svg(icon)).png().toFile(path.join(out, icon.file));
  console.log(`public/icons/${icon.file}`);
}

// Android status-bar badge: white silhouette on transparent (Android uses only the alpha).
const badge = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 32 32" fill="none">
  <ellipse cx="16" cy="16" rx="13" ry="6" transform="rotate(-28 16 16)" stroke="#fff" stroke-width="2.4"/>
  <circle cx="16" cy="16" r="5.5" fill="#fff"/>
  <circle cx="26.6" cy="9.4" r="2.6" fill="#fff"/>
</svg>`);
await sharp(badge).png().toFile(path.join(out, "badge-96.png"));
console.log("public/icons/badge-96.png");

// Export a circle-safe 1024x1024 Mazle profile picture from the canonical logo SVG.
// The 2x2 tile artwork occupies 66% of the canvas width (centered, equal padding)
// so it sits fully inside a circular avatar mask with ~11% radial clearance.
// Uses the Sharp installation provided by the web app's Next.js dependencies.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const source = await readFile(new URL('../public/favicon.svg', import.meta.url), 'utf8');
const artwork = source.replace(/<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
// 1024 canvas; art occupies 66% width (~676px); nested SVG 788px with 4/56 art padding.
// viewBox y=-3 shifts the 1..49 artwork to 4..52, vertically centering it in the 56 box.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
  <rect width="1024" height="1024" fill="#ffffff"/>
  <svg x="118" y="118" width="788" height="788" viewBox="0 -3 56 56">${artwork}</svg>
</svg>`;
await sharp(Buffer.from(svg))
  .flatten({ background: '#ffffff' })
  .png()
  .toFile(fileURLToPath(new URL('../public/profile-picture.png', import.meta.url)));

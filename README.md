# RewampUI Interactive Footer

A zero-dependency WebGL2 + Canvas2D replica of the pixel-dithered landscape footer originally showcased by Palak (RewampUI).

## Features

- **Day / Dusk / Night Radial Shockwave**: Clicking the theme toggle pill triggers an expanding radial transition from the pill center, grading the landscape via 3D color LUTs while sparkling across the Bayer wavefront and rippling `rewampui` from right to left.
- **Per-Letter Vector Wordmark Interaction**: Eight independent vector `Path2D` glyphs (`r, e, w, a, m, p, u, i`) lift cleanly on pointer hover behind foreground mountain and pine occlusion.
- **Adaptive Concentric Focus Lens**: Three-tier cursor lens smooths landscape brushwork at the center while preserving crisp multi-resolution Bayer pixel dithering across the wordmark dissolve (`4.4px` → `2.2px` → `1.5px`).
- **Ambient Living Landscape**: Cursor-flocking butterflies that transform into glowing fireflies at Night, alongside subtle pond glints and meadow breeze.

## Usage

Open `index.html` directly in any modern browser (no build step or local server required).

## Files

- `index.html` — Semantic page shell and footer bar markup
- `styles.css` — Container-query responsive card layout and theme pill styling
- `assets.js` — Embedded base landscape, occlusion/animation masks, 3D LUTs, palettes, and vector glyph paths
- `app.js` — WebGL2 shader pipeline, offscreen vector wordmark/sprite compositing, and spring physics

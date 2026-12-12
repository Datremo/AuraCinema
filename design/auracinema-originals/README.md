# AuraCinema — Final Visual Assets Pack

This archive contains the curated visual assets generated for the AuraCinema concept, grouped by the five agreed production phases. It also includes the approved desktop landing-page concept, the approved mobile Create/Join journey concept, and the eight-frame curtain-opening storyboard collage.

## Folder guide

- `00_Approved_Design_References/` — approved desktop landing page, mobile user journey and curtain-opening storyboard.
- `01_Phase_1_Grand_Curtain_Reveal/` — closed/open curtain artwork, stage background, spotlight effects and brand emblem.
- `02_Phase_2_Theatre_Environment/` — theatre architecture, screen, seating, ceiling, glow and floor layers.
- `03_Phase_3_Atmosphere_Collection/` — morning, daytime, evening, night and custom ambience backgrounds. Reuse these same images as mood thumbnails with CSS cropping; no separate thumbnail files were generated.
- `04_Phase_4_Decorative_Asset_Sheets/` — grouped cinema objects, particle/bokeh effects and decorative ornaments.
- `05_Phase_5_Mobile_and_Supporting_Artwork/` — portrait/mobile artwork and application state illustrations.

## Important production notes

1. These are generated visual assets and design references, not a coded or functional website.
2. The storyboard is a visual timing reference. Implement the actual curtain movement, fades, light changes and staggered UI reveals in GSAP/React.
3. Some files are combined asset sheets. Crop and isolate individual objects before using them as separate UI layers.
4. Some outputs include an alpha channel, but an alpha channel alone does not guarantee a clean cutout. The `ASSET_MANIFEST.csv` records the image dimensions, pixel mode and a basic transparency check. Inspect edges and remove any unintended matte/background before production.
5. Several full theatre scenes have the screen, seating, curtains or lighting baked into one image. Do not stack duplicate layers over these scenes without checking alignment.
6. Keep all UI text, buttons, room forms, navigation, status labels and controls as real HTML/React components rather than relying on text baked into generated artwork.
7. Original generated PNGs have been preserved; no lossy conversion has been applied in this archive.

## Approved interaction flow shown in the mobile concept

1. Open AuraCinema / curtain intro.
2. Landing page with `Get Started`.
3. `Create Theatre` or `Join with Invite`.
4. Create theatre, configure it and share the invitation.

## Desktop landing page

The approved desktop concept is a dark, technology-forward cinema landing page with warm theatrical lighting, a cinematic screen, media capabilities, Create/Join calls to action and selectable ambience modes.

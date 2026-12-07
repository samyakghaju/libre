# Painting liveries

You can paint your own livery for five cars: the LC26 Prototype, the LC25 Prototype, the Mercedes-AMG GT3 Evo, the BMW M4 GT3 Evo and the LC-LMDH. Their bodywork has no UV map, so a livery isn't a texture wrapped around the car like in most sims. It's one square picture with flat views of the car (top, both sides, front and rear, plus the front wing endplates on the F1 cars), and the game projects each view onto the body from that direction, like a slide projector.

Each car has its own template, drawn from its model, so a livery painted for one car won't line up on another, not even between the two F1 cars.

The two F1 cars also have a second template, [the unfolded body](#the-unfolded-body-lc26-and-lc25): the top and both sides of the body laid out as one connected area, the way most livery templates are, so stripes and decals carry across from the top to the sides without a join. You pick one of the two templates per livery.

## The templates

Every car has two files, both 2048 × 2048 pixels, the size the game uses:

- **Guide**: the views of the car laid out as the game reads them, with labels, outlines and light fill. Paint over it, or use it to plan.
- **Overlay**: the same outlines and panel borders on a transparent background, to keep as the top layer while you paint.

| Car | Guide | Overlay |
| :--- | :--- | :--- |
| LC26 Prototype | [LC26 Prototype guide (PNG, 301 KB)](livery-templates/lc26/lc26-template.png) | [LC26 Prototype overlay (PNG, 270 KB)](livery-templates/lc26/lc26-overlay.png) |
| LC26 Prototype, unfolded body | [LC26 unfolded guide (PNG, 313 KB)](livery-templates/lc26/lc26-unfolded-template.png) | [LC26 unfolded overlay (PNG, 296 KB)](livery-templates/lc26/lc26-unfolded-overlay.png) |
| LC25 Prototype | [LC25 Prototype guide (PNG, 294 KB)](livery-templates/lc25/lc25-template.png) | [LC25 Prototype overlay (PNG, 264 KB)](livery-templates/lc25/lc25-overlay.png) |
| LC25 Prototype, unfolded body | [LC25 unfolded guide (PNG, 303 KB)](livery-templates/lc25/lc25-unfolded-template.png) | [LC25 unfolded overlay (PNG, 286 KB)](livery-templates/lc25/lc25-unfolded-overlay.png) |
| Mercedes-AMG GT3 Evo | [AMG GT3 Evo guide (PNG, 356 KB)](livery-templates/amg-gt3/amg-gt3-template.png) | [AMG GT3 Evo overlay (PNG, 320 KB)](livery-templates/amg-gt3/amg-gt3-overlay.png) |
| BMW M4 GT3 Evo | [M4 GT3 Evo guide (PNG, 310 KB)](livery-templates/bmw-m4-gt3/bmw-m4-gt3-template.png) | [M4 GT3 Evo overlay (PNG, 277 KB)](livery-templates/bmw-m4-gt3/bmw-m4-gt3-overlay.png) |
| LC-LMDH | [LC-LMDH guide (PNG, 294 KB)](livery-templates/lc-lmdh/lc-lmdh-template.png) | [LC-LMDH overlay (PNG, 266 KB)](livery-templates/lc-lmdh/lc-lmdh-overlay.png) |

Open a link and save the image (right-click, Save image as).

![The LC26 Prototype's guide. The top half shows the car from above with its nose to the right. Under it are the left side with the nose to the left and the right side with the nose to the right. Along the bottom are the rear view, the front view and the two front wing endplates. Each view is framed and labelled in capitals, the top and side views have an arrow pointing to the front, and dashed lines mark the centre line and the axles.](livery-templates/lc26/lc26-preview.webp)

How to read a guide:

- **Labels and arrows**: every view is named (TOP VIEW, LEFT SIDE, RIGHT SIDE, REAR, FRONT, and FW ENDPLATE L and R on the F1 cars), and the top and side views have an arrow that points to the front of the car. L and R mark the car's left and right halves in the top, front and rear views, on the overlay too. The name tags only ever sit where that view paints nothing, so they never hide part of the car.
- **Big lettering on the car**: words like "← FRONT · LEFT SIDE" or "REAR WING" written across the body show which part of the picture lands on which part of the car. They're there to paint over.
- **Light fill**: where that view really paints the car. Surfaces facing up take the top view, surfaces facing sideways take a side view, and so on, so a sidepod's top takes the top view even though its outline shows in the side view too.
- **Dashed lines**: the centre line and the axles, to line up a stripe or a number between views.
- **Hatched edges**: a narrow hatched strip along the edge of a view marks where part of the car reaches beyond that view. The part takes the colour you paint right at that edge, stretched across it, so keep plain colours there. The LC25 Prototype has them at its front wing tips, rear wing and front wing endplates, and both F1 cars along their front and rear views.
- **Hatched areas on the AMG GT3 Evo**: the front splitter, which always stays bare carbon whatever you paint.

## How to paint one

1. Start from the guide, or start a new 2048 × 2048 canvas and put the overlay on top. Any editor with layers works: Photoshop, GIMP, Krita, Affinity Photo or Photopea.
2. Paint each view the way you'd see the car from that side. The views are already laid out like that, so text and numbers you write the right way round read the right way round on the car. In the left side view the nose points left, in the right side view it points right, the top view has the nose to the right with the car's left side at the top, and the rear and front views are as seen from behind and from in front.
3. Paint past the outlines, and fill every view right up to its frame. Where one view hands over to the next (the top of a sidepod, the edge of the engine cover) the two blend, so carry each colour a little past the outline and make a stripe meet itself where it crosses from the top view to a side view. Any part that reaches beyond a view's frame takes the colour at the very edge of that view, so don't leave the frame lines or the guide's background there.
4. Put text, numbers and logos on surfaces that face one view squarely: sidepod sides, the engine cover and nose from above, the rear wing from behind, doors and bonnet on the GT3s. On curved or angled surfaces they stretch.
5. Near-black becomes carbon. Very dark greys and black (darker than about `#303030`) get a carbon-fibre weave in the game, so use them for bare carbon and `#333333` or lighter for black paint.
6. Hide the guide layers and export the picture as a PNG (WebP or JPEG also work). Keep it 2048 × 2048: the game takes any square size from 1024 to 4096, but 2048 is what it's made for, and phones load it at 1024.

Painting a quick test pattern first (the view names, "L" and "R", and a grid) and looking at it on the car is the fastest way to learn a car's layout.

### Where views overlap

A view paints every surface that faces it along its line of sight, so parts that sit in front of one another share the same spot in that view:

- **Rear wing and the deck under it**: on the GT3s and the LC-LMDH, whatever you paint on the rear wing in the top view also lands on the boot lid or engine cover below it, and shows faintly on the wing's underside, mirrored. Keep the wing in the deck's colours, or put the wing's artwork on its rear face in the rear view instead.
- **Inner faces**: surfaces that face the middle of the car, such as the inside of the front wing endplates and of the rear wing endplates, and the inside of the LC25's sidepod channels, take the other side's view. Keep plain colours near the edges of those parts.
- **LC-LMDH fin**: in the side views the shark fin sits over the rear wheel arch, so both take the same part of the picture.

## The unfolded body (LC26 and LC25)

![The LC26 Prototype's unfolded guide. The top two thirds is the body seen from above with its sides folded out flat: the nose points right, the dashed centre line runs along the middle, the car's left side is unfolded upward and its right side downward. Under it on the left are two narrow side views, left and right, holding only the parts that stand above the body: halo, mirrors, the fin, the rear wing endplates and the small fences on the floor. A box on the right explains how to read the body area. The bottom row is the same as in the other template: rear view, front view and both front wing endplates.](livery-templates/lc26/lc26-unfolded-preview.webp)

The unfolded template lays the body out as one piece. Picture the car from above, then fold its sides out flat like the pages of an open book: the dashed centre line runs along the top of the car (nose, cockpit rim, engine cover), and going away from it you move over the top, down the side and out along the floor, all in one area. A stripe that crosses from the top to a side is one straight stroke, and the area is drawn at the same scale both ways, so a decal on a flat or gently curved panel keeps its shape. Surfaces that slope steeply toward the front or back (the sidepod inlets, the front of the engine cover) still come out squeezed along the car, as in the other template.

How to read it:

- **The two halves**: the upper half is the car's left side, the lower half its right side. The nose points right.
- **Text on the upper half goes upside down.** Folding the left side up turns it over, so write text and numbers there turned half a turn; the in-body lettering on the guide shows how. Text on the lower half (the right side) is written upright.
- **Parts above the body** (halo, mirrors, the fin on the engine cover, the rear wing endplates, the small fences on the floor ahead of the sidepods): their tops sit in the body area where they are seen from above, and their sides take the two narrow side views under it. The left side view has the nose to the left, the right side view the nose to the right, as in the other template.
- **Undersides** take the colour of the top above them, mirrored, as in the other template.
- **Rear, front and front wing endplates**: the bottom row is the same as in the other template.
- **Where a wing, the halo or a mirror meets the body**, the colour hands over from the body area to the side view across a few centimetres, so keep plain colours there.
- **Steps and repeats**: a stripe or a line of text running along the car steps where the sidepod starts, because the body is much wider behind the inlet than ahead of it, and dips toward the floor along the sidepod's tail as the body narrows. A sidepod channel or undercut can also repeat, mirrored, what's painted just above it. The guide's lettering sits where neither happens, so keep decals and text in areas like those too.

Painting works the same as with the other template: paint past the outlines, keep near-black for carbon, and test on the car. To use the unfolded template, add `"layout": "unfolded"` to the livery in your `mod.json`; without it the game reads the picture as the other template:

```json
{ "car": "lc26", "id": "teal-works", "name": "Teal Works", "swatch": ["#00a896", "#111827", "#f0f3bd"], "atlas": "atlas.png", "layout": "unfolded" }
```

### Car notes

- **LC26 Prototype and LC25 Prototype**: separate templates. The LC25 is wider and longer than the painting area in a few places, see the hatching above.
- **The GT3s and the LC-LMDH**: windows, grilles and vents are left out of the views (the grey areas inside the outlines), so paint there never shows.

## Try it in the game

Your own liveries go in a mod package, which the [Nepal Racing desktop app](modding.md) loads (the game on librecorsa.org takes no mods). A package with one livery for the LC26 Prototype is a folder like this:

```text
yourname.lc26-liveries/
  mod.json
  skins/teal-works/atlas.png       your painted picture
  skins/teal-works/thumb.webp      optional picture for the livery picker
```

```json
{
  "format": 1,
  "id": "yourname.lc26-liveries",
  "name": "My 2026 liveries",
  "version": "1.0.0",
  "credit": { "author": "Your Name", "license": "CC BY 4.0", "licenseUrl": "https://creativecommons.org/licenses/by/4.0/" },
  "skins": [
    { "car": "lc26", "id": "teal-works", "name": "Teal Works", "swatch": ["#00a896", "#111827", "#f0f3bd"], "atlas": "atlas.png", "finish": "gloss" }
  ]
}
```

- `car` is `lc26` (LC26 Prototype), `lc25` (LC25 Prototype), `amg-gt3`, `bmw-m4-gt3` or `lc-lmdh`.
- `swatch` is two or three of the livery's main colours, shown in the picker.
- `finish` is optional: `gloss` (the default), `satin`, `matte`, `metallic` or `chrome`.
- `layout` is for the F1 cars only: `unfolded` if you painted on the unfolded template, left out (or `views`) for the other one.

In the desktop app, open **Mods**, choose the folder, then pick your livery in the garage (the F1 cars list it under Installed mods). To have the package checked first, including the picture's size, run `npm run mod -- check <folder>` from a copy of the repository. Only you see a mod livery: online, other players see your car in one of the game's own liveries. [Making mods](modding.md) has every field.

## Send it in

If you'd like your livery in the game for everyone, open a [content request](https://github.com/librecorsa/librecorsa/issues/new?template=content-request.yml) with the picture (or a link to it) and say which licence you're releasing it under (CC BY 4.0 is the simplest). You'll be credited by name. A livery that ships in the game must be your own design and can't carry real teams', sponsors' or drivers' names or logos; made-up sponsors are fine, and so is a colour scheme that only reminds you of a real team. If you use a logo you didn't draw yourself, say where it's from and its licence.

## Where the templates come from

`scripts/cars/build-livery-templates.ts` draws the templates from the cars' own models with the same projection the game uses, so they always match. The unfolded templates come from `scripts/cars/build-livery-unfolded-templates.ts`, which reads each F1 car's body outline (`scripts/cars/build-livery-envelopes.ts` bakes it from the model; the game reads the same file). The models, and so the shapes in the templates, are their authors' work:

- LC26 Prototype: [F1 2026 concept (polygon model)](https://qvistdesigns.framer.website/) by **Qvist Designs**, CC BY 4.0.
- LC25 Prototype: [F1 2025 McLaren MCL39](https://sketchfab.com/3d-models/f1-2025-mclaren-mcl39-c6194270002b401bb25be7e35ab56e34) by **shunqi**, CC BY 4.0.
- LC-LMDH: [LMDh prototype](https://sketchfab.com/models/d786aa263a804254aa92543dda11dba0) by **kilianhoffmann13**, CC BY 4.0.
- Mercedes-AMG GT3 Evo: [Mercedes-AMG GT3](https://sketchfab.com/3d-models/mercedes-amg-gt3-wwwvecarzcom-6a3f7e3455064721b74b7f0b66427a07) by **Vecarz**, CC BY-NC-SA 4.0.
- BMW M4 GT3 Evo: [2025 BMW M4 GT3 EVO G82](https://sketchfab.com/3d-models/2025-bmw-m4-gt3-evo-g82-113f83dd87064697a5ec2511d280b9d5) by **Ddiaz Design**, CC BY-NC-SA 4.0.

The two GT3 templates are shared under CC BY-NC-SA 4.0 like their models (non-commercial, share-alike, credit the author); the others under CC BY 4.0.

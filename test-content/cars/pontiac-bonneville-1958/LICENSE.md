# Licence and Credits

This test fixture is licensed under [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International (CC BY-NC-SA 4.0)](https://creativecommons.org/licenses/by-nc-sa/4.0/).

## Sources

- **Port, physics, engine loops and skins**: [Street Corsa Mods](https://streetcorsamods.com/) (CC BY-NC-SA 4.0; engine loops CC BY 4.0).
- **3D model**: ["1958 Pontiac Bonneville hardtop"](https://sketchfab.com/3d-models/1958-pontiac-bonneville-hardtop-409f32dbd8a1482db928a5610aa21274) by everhard, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Changes made by Nepal Racing

- Converted the body model to glTF (`.glb`), simplified the mesh and applied meshopt compression.
- Kept one livery (`01_graystone_white`) and reduced texture sizes (1024 px cap for paint, 512 px for other colour textures, 256 px for normal maps).
- Added the `librecorsa` livery, painted for Nepal Racing on the model's paint layout.
- Expressed the vehicle physics as a patch (`physics.json`) on Nepal Racing's base road-car model.
- Left out all Kunos Simulazioni parts (driver pose, steering and shift animations, `driver_base_pos.knh`, `collider.kn5`) and all original sound effects (gear, door, skid, transmission, wind and limiter samples), keeping only Street Corsa Mods' interior and exterior engine loops.

## Trademarks

The Pontiac emblem, model names and tyre lettering belong to their respective owners.

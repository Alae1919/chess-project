# Models on the desk

Every model here was generated from reference pictures (`design/refs/desk/props/`) and is the project's own: the
lamp, the mug, the books, the desk, the man in his wing chair and the plant. The bookcases, the floor, the rug and the
man's watch are drawn by the scripts in `tools/desk-assets/room/`. No third-party model is
shipped, so none needs an attribution.

Each file was made lighter for the web with `tools/desk-assets/optimize-props.sh`: textures reduced to 1024 px and
converted to WebP, unused data removed, and for the pieces that are seen from
afar or in part (the desk, the books, the plant) fewer triangles.

The desk is in the scene for its edge and its shadow: its top is covered by a photograph of walnut (`../desk-wood.webp`,
made from the user's own generated picture).

`room.glb` is what stands behind the desk: the man in his chair, the bookcases, the floor and its rug, at their real size, with their light
already in their pictures (path-traced in Blender by `tools/desk-assets/room/`). The game draws it without lighting it again.

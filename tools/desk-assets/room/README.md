# The room behind the desk

Makes `frontend/src/assets/desk/props/room.glb`: the opponent in his chair and the bookcases, at real size (1 unit is about
4.5 cm; the desk is 75 cm high), with their light path-traced in Blender and stored in their pictures.

Needs Python 3.13 with `pip install bpy pillow numpy`, and the full-size models in `design/generated/desk/props/` (not in git).

```sh
cd tools/desk-assets/room
export ROOM_OUT=/tmp/room
python titles.py $ROOM_OUT                        # the titles on the books' spines
python bake.py man 1 && python bake.py furn 1     # about 4 and 10 minutes on 4 cores; quality 0.25 for a quick look
python pack.py $ROOM_OUT man 1.1 2048             # folder, model, brightest value kept, picture size
python pack.py $ROOM_OUT furn 1.1 3072
python assemble.py $ROOM_OUT $ROOM_OUT/raw.glb
npx @gltf-transform/cli@4.5.1 weld $ROOM_OUT/raw.glb $ROOM_OUT/welded.glb
npx @gltf-transform/cli@4.5.1 quantize $ROOM_OUT/welded.glb ../../../frontend/src/assets/desk/props/room.glb
```

`furn.py` draws the bookcases and each book, `man.py` gives the opponent his cloth, leather, skin and watch, `block.py` holds
the shared helpers. Moving the lamp or the camera in the game does not change this light: bake again.

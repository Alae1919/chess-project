import bpy,sys
import bmesh  # comes with bpy: after it
d,out=sys.argv[-2:]
bpy.ops.wm.read_factory_settings(use_empty=True)
for n in('furn','man','floor'):
  bpy.ops.import_scene.gltf(filepath=f'{d}/{n}.glb');o=[x for x in bpy.context.selected_objects if x.type=='MESH'][0];o.name=n
  m=bpy.data.materials.new(n);m.use_nodes=True;t=m.node_tree;i=t.nodes.new('ShaderNodeTexImage');i.image=bpy.data.images.load(f'{d}/{n}.webp');t.links.new(i.outputs[0],t.nodes['Principled BSDF'].inputs['Base Color']);o.data.materials.clear();o.data.materials.append(m)
# The shelves again on either side, for a wide window with the camera turned: the left half once more to the left, the right half
# to the right (the faces that look the right way), as further uses of the same shapes, which add nothing to the file.
# Six bays of 17 units: cut in the middle, and square at both ends.
f=bpy.data.objects['furn'];bpy.context.view_layer.update();f.data.transform(f.matrix_world);f.parent=None;f.matrix_world.identity()
for side in(-1,1):
  h=f.copy();h.data=f.data.copy();h.name='shelves';bpy.context.scene.collection.objects.link(h)
  B=bmesh.new();B.from_mesh(h.data)
  for at,keep in((0,side),(51*side,-side)):
    bmesh.ops.bisect_plane(B,geom=B.verts[:]+B.edges[:]+B.faces[:],plane_co=(at,0,0),plane_no=(-keep,0,0),clear_outer=True)
  B.to_mesh(h.data);B.free()
  g=h.copy();g.location.x=51*side;bpy.context.scene.collection.objects.link(g)
bpy.data.objects.remove(f)
bpy.ops.export_scene.gltf(filepath=out,export_normals=False,export_image_format='AUTO')

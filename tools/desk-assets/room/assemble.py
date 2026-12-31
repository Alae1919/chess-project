import bpy,sys
d,out=sys.argv[-2:]
bpy.ops.wm.read_factory_settings(use_empty=True)
for n in('furn','man'):
  bpy.ops.import_scene.gltf(filepath=f'{d}/{n}.glb');o=[x for x in bpy.context.selected_objects if x.type=='MESH'][0];o.name=n
  m=bpy.data.materials.new(n);m.use_nodes=True;t=m.node_tree;i=t.nodes.new('ShaderNodeTexImage');i.image=bpy.data.images.load(f'{d}/{n}.webp');t.links.new(i.outputs[0],t.nodes['Principled BSDF'].inputs['Base Color']);o.data.materials.clear();o.data.materials.append(m)
bpy.ops.export_scene.gltf(filepath=out,export_normals=False,export_image_format='AUTO')

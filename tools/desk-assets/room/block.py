# The game's units and axes in Blender: 1 unit is about 4.5 cm, the board's middle is the origin, b(x,y,z) turns the
# game's y-up into Blender's z-up. T is the desk's top, F the floor: 16.7 units, a real table's 75 cm.
import bpy,math,mathutils,sys
V=mathutils.Vector
import os
ROOT=os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../..'))
U=os.environ.get('DESK_MODELS',ROOT+'/design/generated/desk/props')+'/'      # the full models (not in git)
A=ROOT+'/frontend/src/assets/desk/props/'   # the ones the game ships
OUT=os.environ.get('ROOM_OUT',ROOT+'/tools/desk-assets/room/out/')
T=-0.47;F=T-16.7
b=lambda x,y,z:V((x,-z,y))
bpy.ops.wm.read_factory_settings(use_empty=True)
S=bpy.context.scene
def imp(p,k,at,ky=1,flip=1,turn=0):
  bpy.ops.import_scene.gltf(filepath=p);o=[x for x in bpy.context.selected_objects if x.type=='MESH'][0]
  o.parent=None;o.rotation_mode='XYZ'
  me=o.data;R=mathutils.Matrix.Rotation(turn,4,'Z');me.transform(R@o.matrix_world);o.matrix_world.identity()
  me.transform(mathutils.Matrix.Diagonal((k*flip,k,k*ky,1)));zs=[v.co.z for v in me.vertices];me.transform(mathutils.Matrix.Translation((0,0,-min(zs))));o.location=b(*at);return o
def desk(): 
  o=imp(A+'desk.glb',28/1.97,(1.5,F,.35),turn=math.pi);vs=[v.co for v in o.data.vertices];h=max(v.z for v in vs);d=max(v.y for v in vs)-min(v.y for v in vs);o.data.transform(mathutils.Matrix.Diagonal((1,20/d,16.7/h,1)));return o
def person(z=-12.55,h=29.5,x=-1): return imp(U+'person.glb',h/1.96,(x,F,z))
def mat(n,c,r=.5):
  m=bpy.data.materials.new(n);m.use_nodes=True;q=m.node_tree.nodes['Principled BSDF'];q.inputs['Base Color'].default_value=(*c,1);q.inputs['Roughness'].default_value=r;return m
def box(x0,x1,y0,y1,z0,z1,m):
  bpy.ops.mesh.primitive_cube_add(size=1,location=b((x0+x1)/2,(y0+y1)/2,(z0+z1)/2));o=bpy.context.object;o.scale=(x1-x0,abs(z1-z0),y1-y0);o.data.materials.append(m);return o
def cam(name,elev,yaw=0,d=12.1,off=41,ty=.25,tz=.1):
  c=bpy.data.cameras.new(name);c.sensor_fit='VERTICAL';c.angle=math.radians(56);o=bpy.data.objects.new(name,c);p=b(math.sin(yaw)*math.cos(elev)*d,ty+math.sin(elev)*d,tz+math.cos(yaw)*math.cos(elev)*d);o.location=p;o.rotation_euler=(b(0,ty,tz)-p).to_track_quat('-Z','Y').to_euler();c.shift_y=-off/758;S.collection.objects.link(o);return o
def light(n,typ,at,e,col,size=1,tgt=None):
  l=bpy.data.lights.new(n,typ);l.energy=e;l.color=col
  if typ=='AREA': l.size=size
  elif typ!='SUN': l.shadow_soft_size=size
  o=bpy.data.objects.new(n,l);o.location=b(*at);S.collection.objects.link(o)
  if tgt:o.rotation_euler=(b(*tgt)-b(*at)).to_track_quat('-Z','Y').to_euler()
  return o
def setup(sp=16,w=960):
  S.render.engine='CYCLES';S.cycles.samples=sp;S.cycles.use_denoising=True;S.render.resolution_x=w;S.render.resolution_y=round(w*758/1440)
  W=bpy.data.worlds.new('w');S.world=W;W.use_nodes=True;W.node_tree.nodes['Background'].inputs[0].default_value=(1,.7,.45,1);W.node_tree.nodes['Background'].inputs[1].default_value=.25

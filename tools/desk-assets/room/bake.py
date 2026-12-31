# python bake.py <man|furn|floor> <quality>: path-traces the room's light into one picture for that model.
# Only the faces that the game's camera can see are kept. Quality 1 is what ships; 0.25 is a quick look.
from block import *
import furn,man as mm,time
os.makedirs(OUT,exist_ok=True);what=sys.argv[-2];q=float(sys.argv[-1])
table=desk();p=mm.man();w=mm.watch((-4.75,11.8,3.95),(.7,0,.7),(-.35,-1,.45),1.3);f=furn.build();ro=furn.room();fl=furn.floor()
box(-4.97,4.97,T,0,-4.97,4.97,mat('b',(.4,.2,.08)))
def lights():
  light('lamp','POINT',(-8.2,3.4,-2.4),2600,(1,.66,.36),.5)
  light('key','AREA',(-16,24,-8),15000,(1,.76,.52),9,(-2,0,-16))
  for x in(-34,-12,14,36): light('s','AREA',(x,F+46,-28),5200,(1,.68,.4),6,(x,F+20,-39))
  light('rim','AREA',(16,10,-27),2500,(1,.62,.35),5,(0,4,-14))
lights();setup(24,1440)
home=cam('home',.56,0,10.6,-10);S.camera=home
def join(os):
  bpy.ops.object.select_all(action='DESELECT')
  for o in os:o.select_set(True)
  bpy.context.view_layer.objects.active=os[0];bpy.ops.object.join();return os[0]
bpy.context.view_layer.update()
for o in w:
  me=o.data;me.transform(o.matrix_world);o.matrix_world.identity()
  while me.uv_layers:me.uv_layers.remove(me.uv_layers[0])
  me.uv_layers.new(name=p.data.uv_layers[0].name)
p=join([p]+w)
bpy.context.view_layer.update();dg=bpy.context.evaluated_depsgraph_get()
# where the game's camera can be (desk-camera.ts, DESK_LIMITS), and on its way to the view from straight above
cams=[b(px+math.sin(y)*math.cos(e)*d,.25+math.sin(e)*d,.1+pz+math.cos(y)*math.cos(e)*d)
  for y in(-.27,0,.27) for e in(.44,.6,.8,1.,1.2) for d in(9,15) for px,pz in((0,0),(1.6 if y>0 else -1.6,1),(-1.6 if y>0 else 1.6,-1))]
cams+=[b(0,h,z) for h in(11,15,20) for z in(.5,2,4)]
edge=max((table.matrix_world@v.co).y for v in table.data.vertices)
ends=[f((table.matrix_world@v.co).x for v in table.data.vertices) for f in(min,max)]
def cull(o):
  me=o.data;keep=[]
  for f in me.polygons:
    c=f.center;ok=False
    if c.z>14:keep.append(False);continue
    pts=[c]+[c.lerp(me.vertices[v].co,.9) for v in f.vertices]
    for cp in cams:
      if f.normal.dot(cp-c)<=0:continue
      for x in pts:
        d=x-cp;L=d.length;h=S.ray_cast(dg,cp,d/L,distance=L-.03)
        # what the desk hides only just, near its edge, is kept: the game's desk and camera are not this scene's to a hair
        if not h[0] or (h[4].name==table.name and (h[1].x<ends[0]+2 or h[1].x>ends[1]-2 or h[1].y>edge-2)):ok=True;break
      if ok:break
    keep.append(ok)
  import bmesh;B=bmesh.new();B.from_mesh(me);B.faces.ensure_lookup_table()
  bmesh.ops.delete(B,geom=[B.faces[i] for i,k in enumerate(keep) if not k],context='FACES');n=len(B.faces);B.to_mesh(me);B.free();print('CULL',o.name,len(keep),n,flush=True)
if what=='look':  # the scene itself, from a few of the game's views
  setup(24,1100)
  only=os.environ.get('LOOK','');
  for n,a in {'home':(.56,0,12.6),'high':(.95,-.1,12.6),'higher':(1.15,.2,12.6),'man':(.9,0,15,0,-1,-11),'rug':(1.0,.3,30,0,-8,-16)}.items():
    if only and n not in only:continue
    S.camera=cam(n,*a);S.render.filepath=f'{OUT}/look-{n}.png';bpy.ops.render.render(write_still=True)
  sys.exit()
o={'furn':f,'man':p,'floor':fl}[what]
t=time.time()
src=o.copy();src.data=o.data.copy()   # the whole object keeps casting its light and shade; the culled copy takes the bake
if what!='floor':cull(src)
S.collection.objects.link(src)
o.hide_render=True                     # the copy replaces it: what is culled was unseen, but its shadow matters little
me=src.data;uv=me.uv_layers.new(name='bake');me.uv_layers.active=uv;uv.active_render=False
bpy.ops.object.select_all(action='DESELECT');src.select_set(True);bpy.context.view_layer.objects.active=src

if what!='floor':
  bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.uv.smart_project(angle_limit=math.radians(60),island_margin=.0006 if what=='furn' else .003,area_weight=.3);bpy.ops.object.mode_set(mode='OBJECT')
size=int({'furn':3072,'man':2048,'floor':2048}[what]*q);im=bpy.data.images.new('bk',size,size//2 if what=='floor' else size,float_buffer=True,alpha=True)
im.generated_color=(0,0,0,0)
for m in me.materials:
  n=m.node_tree.nodes.new('ShaderNodeTexImage');n.image=im;m.node_tree.nodes.active=n;n.select=True
S.cycles.samples=int(40 if q==1 else 24);S.render.bake.view_from='ACTIVE_CAMERA';S.render.bake.margin=6
print('BAKE',size,time.time()-t,flush=True)
bpy.ops.object.bake(type='COMBINED',use_clear=False)
im.filepath_raw=f'{OUT}/{what}.exr';im.file_format='OPEN_EXR';im.save()
for x in list(me.uv_layers):
  if x.name!='bake':me.uv_layers.remove(x)
for a in list(me.color_attributes):me.color_attributes.remove(a)
bpy.data.images.load(im.filepath_raw);src.name=what
me.materials.clear();me.materials.append(bpy.data.materials.new(what))
bpy.ops.export_scene.gltf(filepath=f'{OUT}/{what}.glb',use_selection=True,export_normals=False,export_materials='EXPORT')
print('DONE',time.time()-t,flush=True)

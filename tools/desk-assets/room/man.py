import bpy,bmesh,math
from block import *
def man(z=-12.55):
  o=person(z);bpy.context.view_layer.update();me=o.data;o.name='man'
  me.transform(o.matrix_world);o.matrix_world.identity()
  B=bmesh.new();B.from_mesh(me)
  B.faces.ensure_lookup_table()
  bmesh.ops.remove_doubles(B,verts=B.verts,dist=.0005)
  B.to_mesh(me);B.free()
  for f in me.polygons:f.use_smooth=True
  m=me.materials[0];t=m.node_tree;N=t.nodes;L=t.links;q=[n for n in N if n.type=='BSDF_PRINCIPLED'][0]
  tex=[n for n in N if n.type=='TEX_IMAGE'][0];uv=N.new('ShaderNodeUVMap');uv.uv_map=me.uv_layers[0].name;L.new(uv.outputs[0],tex.inputs[0])
  def M(op,x,y=None):
    k=N.new('ShaderNodeMath');k.operation=op
    for i,v in enumerate((x,y)):
      if hasattr(v,'node'):L.new(v,k.inputs[i])
      elif v is not None:k.inputs[i].default_value=v
    return k.outputs[0]
  def step(v,a,b_):
    r=N.new('ShaderNodeMapRange');r.interpolation_type='SMOOTHSTEP';L.new(v,r.inputs[0]);r.inputs[1].default_value=a;r.inputs[2].default_value=b_;return r.outputs[0]
  def mix(f,x,y,mode='MIX'):
    k=N.new('ShaderNodeMix');k.data_type='RGBA';k.blend_type=mode
    for v,i in((f,0),(x,6),(y,7)):
      if hasattr(v,'node'):L.new(v,k.inputs[i])
      else:k.inputs[i].default_value=v
    return k.outputs[2]
  sp=N.new('ShaderNodeSeparateColor');L.new(tex.outputs[0],sp.inputs[0]);r,g,bl=sp.outputs
  ratio=M('DIVIDE',r,M('ADD',g,.002))
  skin=M('MULTIPLY',step(r,.05,.13),step(ratio,1.15,1.3))
  px=N.new('ShaderNodeTexCoord');pq=N.new('ShaderNodeSeparateXYZ');L.new(px.outputs['Object'],pq.inputs[0])
  side=step(M('ABSOLUTE',M('ADD',pq.outputs[0],1)),8.3,8.7)
  side=M('MULTIPLY',side,M('SUBTRACT',1,step(r,.2,.3)))  # out there only the hand on the armrest is that bright
  skin=M('MULTIPLY',skin,M('SUBTRACT',1,side))
  # his other wrist and its bracelet, on the armrest: the picture alone reads as leather there
  dw=N.new('ShaderNodeVectorMath');dw.operation='DISTANCE';L.new(px.outputs['Object'],dw.inputs[0]);dw.inputs[1].default_value=(5.65,-z-1.95,-.75)
  skin=M('MAXIMUM',skin,M('SUBTRACT',1,step(dw.outputs['Value'],1.0,1.5)))
  leather=M('MULTIPLY',M('MAXIMUM',side,M('MULTIPLY',step(ratio,1.15,1.32),step(r,.012,.03))),M('SUBTRACT',1,skin))
  cloth=M('SUBTRACT',1,M('MAXIMUM',skin,leather))
  tc=N.new('ShaderNodeTexCoord');P=N.new('ShaderNodeSeparateXYZ');L.new(tc.outputs['Object'],P.inputs[0]);x,y_,zz=P.outputs
  # herringbone tweed: slanted threads that change direction every few millimetres, and flecks
  zig=M('ABSOLUTE',M('SUBTRACT',M('FRACT',M('MULTIPLY',x,2.2)),.5))
  weave=M('SINE',M('MULTIPLY',M('ADD',M('MULTIPLY',zz,1),M('MULTIPLY',zig,.75)),62))
  n1=N.new('ShaderNodeTexNoise');L.new(tc.outputs['Object'],n1.inputs[0]);n1.inputs['Scale'].default_value=14;n1.inputs['Detail'].default_value=6
  fleck=step(n1.outputs[0],.35,.7)
  k=M('ADD',M('MULTIPLY',weave,.16),M('ADD',.72,M('MULTIPLY',fleck,.6)))
  cb=N.new('ShaderNodeCombineColor');[L.new(k,cb.inputs[i]) for i in range(3)]
  tw=mix(1,mix(1,tex.outputs[0],(1.95,1.5,1.35,1),'MULTIPLY'),cb.outputs[0],'MULTIPLY')
  bc=N.new('ShaderNodeHueSaturation');bc.inputs['Saturation'].default_value=1.15;bc.inputs['Value'].default_value=.6;L.new(tex.outputs[0],bc.inputs['Color'])
  col=mix(cloth,mix(leather,mix(1,bc.outputs[0],(1.0,.74,.6,1),'MULTIPLY'),mix(1,tex.outputs[0],(.9,.62,.55,1),'MULTIPLY')),tw)
  for l in list(q.inputs['Base Color'].links):L.remove(l)
  L.new(col,q.inputs['Base Color'])
  ro=M('ADD',M('MULTIPLY',cloth,.92),M('ADD',M('MULTIPLY',skin,.58),M('MULTIPLY',leather,.42)))
  for l in list(q.inputs['Roughness'].links):L.remove(l)
  L.new(ro,q.inputs['Roughness']);q.inputs['Metallic'].default_value=0
  L.new(M('MULTIPLY',skin,.06),q.inputs['Subsurface Weight']);q.inputs['Subsurface Radius'].default_value=(.22,.07,.04);q.inputs['Subsurface Scale'].default_value=1
  L.new(M('MULTIPLY',cloth,.05),q.inputs['Sheen Weight'])
  n2=N.new('ShaderNodeTexNoise');L.new(tc.outputs['Object'],n2.inputs[0]);n2.inputs['Scale'].default_value=26;n2.inputs['Detail'].default_value=5
  h=M('ADD',M('MULTIPLY',cloth,M('MULTIPLY',weave,.5)),M('MULTIPLY',M('MAXIMUM',skin,leather),M('MULTIPLY',n2.outputs[0],.35)))
  bp=N.new('ShaderNodeBump');bp.inputs['Strength'].default_value=.35;bp.inputs['Distance'].default_value=.03;L.new(h,bp.inputs['Height']);L.new(bp.outputs[0],q.inputs['Normal'])
  return o
def ray(camo,px,py,W=1440,H=758):
  """Where the camera's pixel lands in the scene"""
  bpy.context.view_layer.update();c=camo.data;h=math.tan(c.angle/2)
  d=V(((px/W-.5)*2*h*W/H,((.5-py/H)+c.shift_y*1)*2*h,-1));d=(camo.matrix_world.to_3x3()@d).normalized()
  hit=S.ray_cast(bpy.context.evaluated_depsgraph_get(),camo.matrix_world.translation,d);return hit

def watch(at,axis,face,r=.72):
  """at: middle of the wrist; axis: along the forearm; face: the way the dial looks (Blender coordinates)"""
  ax=V(axis).normalized();fz=V(face);fz=(fz-ax*fz.dot(ax)).normalized();sx=ax.cross(fz);out=[]
  R=mathutils.Matrix((sx,ax,fz)).transposed().to_4x4();M0=mathutils.Matrix.Translation(V(at))@R
  def ring(r0,w,th,mt,seg=40):
    vs=[];fs=[]
    for i in range(seg):
      a=2*math.pi*i/seg
      for rr,y in((r0,-w),(r0+th,-w*.9),(r0+th,w*.9),(r0,w)): vs.append((rr*math.sin(a)*.95,y,rr*math.cos(a)*.92))
    for i in range(seg):
      for k in range(4): fs.append((i*4+k,((i+1)%seg)*4+k,((i+1)%seg)*4+(k+1)%4,i*4+(k+1)%4))
    me=bpy.data.meshes.new('strap');me.from_pydata(vs,[],fs);me.materials.append(mt);o=bpy.data.objects.new('strap',me);o.matrix_world=M0;S.collection.objects.link(o);out.append(o)
  ring(r,.2,.07,mat('strap',(.03,.012,.008),.5))
  def disc(rad,h0,h1,mt):
    bpy.ops.mesh.primitive_cylinder_add(vertices=40,radius=rad,depth=h1-h0);o=bpy.context.object;o.matrix_world=M0@mathutils.Matrix.Translation((0,0,r*.92+(h0+h1)/2));o.data.materials.append(mt);out.append(o)
  g=mat('gold',(.85,.55,.2),.22);g.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value=1
  disc(.4,.02,.17,g);disc(.33,.17,.175,mat('dial',(.02,.025,.03),.2))
  for i in range(12):
    a=i*math.pi/6
    bpy.ops.mesh.primitive_cube_add(size=1);o=bpy.context.object;o.matrix_world=M0@mathutils.Matrix.Translation((.27*math.sin(a),.27*math.cos(a),r*.92+.18))@mathutils.Matrix.Rotation(-a,4,'Z')@mathutils.Matrix.Diagonal((.018,.06,.008,1));o.data.materials.append(g);out.append(o)
  for a,l in((.9,.2),(-1.1,.27)):
    bpy.ops.mesh.primitive_cube_add(size=1);o=bpy.context.object;o.matrix_world=M0@mathutils.Matrix.Rotation(-a,4,'Z')@mathutils.Matrix.Translation((0,l/2,r*.92+.19))@mathutils.Matrix.Diagonal((.02,l,.008,1));o.data.materials.append(g);out.append(o)
  return out

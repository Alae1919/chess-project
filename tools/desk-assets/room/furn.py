# Detailed bookcases, wall and floor, in the scene's units (1 unit = 4.5 cm)
import random,bpy,math
from block import *
R=random.Random(7)
verts=[];faces=[];cols=[];uvs=[];mats=[]
def quad(ps,c,uv=None,m=0):
  n=len(verts);verts.extend(ps);faces.append(tuple(range(n,n+len(ps))));cols.append(c);uvs.append(uv or [(-1,-1)]*len(ps));mats.append(m)
def xf(ps,o,rz):
  c,s=math.cos(rz),math.sin(rz);return [(o[0]+x*c-y*s,o[1]+x*s+y*c,o[2]+z) for x,y,z in ps]
def cbox(x0,x1,y0,y1,z0,z1,c,m=0,back=False,o=(0,0,0),rz=0):
  P=lambda *p:xf(p,o,rz)
  quad(P((x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)),c,None,m)
  quad(P((x0,y1,z1),(x1,y1,z1),(x1,y1,z0),(x0,y1,z0)),c,None,m)
  quad(P((x1,y0,z1),(x1,y0,z0),(x1,y1,z0),(x1,y1,z1)),c,None,m)
  quad(P((x0,y0,z0),(x0,y0,z1),(x0,y1,z1),(x0,y1,z0)),c,None,m)
  quad(P((x0,y0,z0),(x1,y0,z0),(x1,y0,z1),(x0,y0,z1)),c,None,m)
PAL=[(.13,.018,.014),(.022,.035,.075),(.018,.05,.03),(.22,.10,.04),(.02,.017,.015),(.10,.04,.018),(.075,.012,.022),(.30,.20,.11),(.045,.022,.05),(.16,.055,.02)]
def book(o,w,h,d,rz=0,c=None):
  """A leather book: rounded spine towards +z, raised bands, page block a little inside the covers"""
  c=c or R.choice(PAL);k=R.uniform(.75,1.3);c=tuple(x*k for x in c);t=R.randrange(24);N=6;bulge=min(w*.22,.22)
  arc=[(w*i/N,bulge*math.sin(math.pi*i/N)) for i in range(N+1)]
  ys=[0]
  for b_ in (.16,.33,.62,.8): ys+=[h*b_-.07,h*b_-.045,h*b_+.045,h*b_+.07]
  ys.append(h);rad=[0]+[0,.055,.055,0]*4+[0]
  for j in range(len(ys)-1):
    for i in range(N):
      q=[]
      uv=[]
      for (ii,jj) in((i,j),(i+1,j),(i+1,j+1),(i,j+1)):
        q.append((arc[ii][0],ys[jj],arc[ii][1]+rad[jj]));uv.append((t+ii/N,ys[jj]/h))
      quad(xf(q,o,rz),c,uv,1)
  P=lambda *p:xf(p,o,rz)
  e=.09
  for x0,x1 in((0,e),(w-e,w)): cbox(x0,x1,0,h,-d,0,c,2,o=o,rz=rz)
  cbox(e,w-e,.12,h-.13,-d+.12,0,(.55,.42,.27),3,o=o,rz=rz)
def lathe(o,prof,c,m,n=28):
  for (r0,y0),(r1,y1) in zip(prof,prof[1:]):
    for i in range(n):
      a,b_=2*math.pi*i/n,2*math.pi*(i+1)/n
      quad([(o[0]+r*math.sin(t),o[1]+y,o[2]+r*math.cos(t)) for r,y,t in((r0,y0,a),(r0,y0,b_),(r1,y1,b_),(r1,y1,a))],c,None,m)
WOOD=(.12,.045,.018)
def mould(x0,x1,y0,y1,z,c=WOOD,step=.35):
  cbox(x0,x1,y0,y1,z-1,z+step,c);cbox(x0,x1,y0+.18*(y1-y0),y1-.18*(y1-y0),z,z+step*1.6,c)
def bookcases():
  Z=-38;D=6.4;BW=17;n=6;X0=-n*BW/2;base=14
  cbox(X0-1,-X0+1,F,F+50,Z-D-.6,Z-D,(.05,.018,.008))
  for i in range(n+1):
    x=X0+i*BW;cbox(x-.6,x+.6,F+base,F+49,Z-D,Z+.15,WOOD)
    for dx in(-.32,0,.32): cbox(x+dx-.09,x+dx+.09,F+base+1.4,F+46.5,Z+.1,Z+.3,WOOD)
    cbox(x-.85,x+.85,F+base,F+base+1.1,Z,Z+.5,WOOD);cbox(x-.85,x+.85,F+46.7,F+48,Z,Z+.5,WOOD)
  cbox(X0-1.5,-X0+1.5,F+48,F+49.2,Z-D,Z+1,WOOD);cbox(X0-2,-X0+2,F+49.2,F+50.4,Z-D,Z+1.7,WOOD)
  # lower cabinets, their counter, and panelled doors with brass knobs
  cbox(X0-1,-X0+1,F,F+base-1,Z-D,Z+2,WOOD);cbox(X0-1.4,-X0+1.4,F+base-1,F+base-.3,Z-D,Z+2.7,WOOD);cbox(X0-1.2,-X0+1.2,F+base-.3,F+base,Z-D,Z+2.4,WOOD);cbox(X0-1.3,-X0+1.3,F,F+1.6,Z,Z+2.5,WOOD)
  for i in range(n):
    for k in range(2):
      a=X0+i*BW+.9+k*(BW-1.4)/2;w=(BW-2.4)/2-.1
      if (i+k)%3==0:
        for q in range(3):
          y=F+2.3+q*3.5;cbox(a,a+w,y,y+3.2,Z+2,Z+2.35,WOOD);cbox(a+.45,a+w-.45,y+.45,y+2.75,Z+2.36,Z+2.55,WOOD);lathe((a+w/2,y+1.45,Z+2.7),[(0,-.28),(.28,-.1),(.28,.1),(0,.28)],(.7,.42,.14),4)
      else:
        y0,y1=F+2.3,F+12.5
        for e in((a,a+1,y0,y1),(a+w-1,a+w,y0,y1),(a+1,a+w-1,y0,y0+1.1),(a+1,a+w-1,y1-1.1,y1)): cbox(e[0],e[1],e[2],e[3],Z+2,Z+2.4,WOOD)
        cbox(a+1.5,a+w-1.5,y0+1.6,y1-1.6,Z+1.9,Z+2.25,WOOD)
        lathe((a+(w-.5 if k==0 else .5),(y0+y1)/2,Z+2.65),[(0,-.28),(.28,-.1),(.28,.1),(0,.28)],(.7,.42,.14),4)
  tops=[base,base+8,base+15.6,base+22.8,base+29.4,F]
  for s in range(5):
    y=F+tops[s];H=(tops[s+1] if s<4 else 48)-tops[s]-.7 if s<4 else 4
    if s: cbox(X0,-X0,y-.6,y,Z-D,Z-.1,WOOD);cbox(X0,-X0,y-.5,y-.1,Z-.1,Z+.08,WOOD)
    for i in range(n):
      x=X0+i*BW+.65;end=x+BW-1.35
      while x<end-1.2:
        r=R.random()
        if r<.07 and end-x>5:       # a pile lying flat, something on top
          yy=y;w=R.uniform(3.6,4.4)
          for q in range(R.randint(2,4)):
            t=R.uniform(.6,.95);n0=len(verts);book((0,0,0),t,w*R.uniform(.9,1),3.6)
            off=R.uniform(-.2,.2)
            for v in range(n0,len(verts)): a,b_,c_=verts[v];verts[v]=(x+off+b_,yy+t-a,Z-1.1+c_)
            yy+=t
          if s<4: lathe((x+w/2,yy,Z-2.6),[(.75,0),(.75,.15),(.3,.3),(.22,1),(.5,1.25),(.5,1.5),(0,1.75)],(.65,.4,.14),4)
          x+=w+.5
        elif r<.12 and end-x>4:     # a vase
          lathe((x+1.5,y,Z-2.4),[(.6,0),(1.1,.9),(1.25,2),(.8,3.2),(.45,3.8),(.62,4.3)],R.choice([(.03,.06,.09),(.35,.22,.12),(.10,.02,.02)]),5);x+=3.3
        elif r<.16 and end-x>5:     # a framed picture
          cbox(x+.2,x+3.8,y,y+4.6,Z-2.2,Z-1.9,(.5,.3,.1),4);cbox(x+.6,x+3.4,y+.4,y+4.2,Z-1.95,Z-1.85,R.choice([(.35,.27,.17),(.10,.13,.12)]),5);x+=4.4
        elif r<.20: x+=R.uniform(.5,1.6)
        else:
          c=R.choice(PAL);h0=R.uniform(4.7,min(6.6,H-.4));cnt=R.choice([1,2,3,4,6]);w0=R.uniform(.6,1.25);same=R.random()<.6
          for q in range(cnt):
            w=w0 if same else R.uniform(.55,1.3);h=h0 if same else R.uniform(4.5,min(6.6,H-.4))
            if x+w>end:break
            book((x,y,Z-.75-R.uniform(0,.35)),w,h,4.4,0,c if same else None);x+=w+.015
          if R.random()<.18 and end-x>3.2:
            a=R.uniform(.12,.24);h=min(5.6,H-.6);w=.8;book((x+h*math.sin(a),y,Z-.9),w,h,4.3,a);x+=h*math.sin(a)+w+.15
def build():
  bookcases()
  me=bpy.data.meshes.new('furniture');me.from_pydata([tuple(b(*v)) for v in verts],[],faces)
  ca=me.color_attributes.new('Col','FLOAT_COLOR','CORNER');u=me.uv_layers.new(name='sp');i=0
  for f,(c,uv) in enumerate(zip(cols,uvs)):
    me.polygons[f].material_index=mats[f]
    for k in range(len(uv)): ca.data[i].color=(*c,1);u.data[i].uv=uv[k];i+=1
  o=bpy.data.objects.new('furniture',me);S.collection.objects.link(o)
  mk=lambda *a:me.materials.append(shader(*a))
  mk('wood',.38,0,'wood');mk('spine',.42,0,'spine');mk('cover',.5,0,'leather');mk('pages',.9,0,'pages');mk('brass',.25,1,None);mk('glaze',.2,0,None)
  for f in me.polygons: f.use_smooth=mats[f.index] in(4,5)
  bpy.context.view_layer.objects.active=o;import bmesh;B=bmesh.new();B.from_mesh(me);bmesh.ops.remove_doubles(B,verts=[v for v in B.verts if any(f.material_index in(4,5) for f in v.link_faces)],dist=.0005);B.to_mesh(me);B.free();return o
def shader(n,rough,metal,kind):
  m=bpy.data.materials.new(n);m.use_nodes=True;t=m.node_tree;N=t.nodes;L=t.links;q=N['Principled BSDF'];q.inputs['Metallic'].default_value=metal;q.inputs['Roughness'].default_value=rough
  a=N.new('ShaderNodeVertexColor');a.layer_name='Col';col=a.outputs[0]
  tc=N.new('ShaderNodeTexCoord');geo=tc.outputs['Object']
  def mix(f,x,y,mode='MIX'):
    k=N.new('ShaderNodeMix');k.data_type='RGBA';k.blend_type=mode
    if hasattr(f,'node'):L.new(f,k.inputs[0])
    else:k.inputs[0].default_value=f
    for v,i in((x,6),(y,7)):
      if hasattr(v,'node'):L.new(v,k.inputs[i])
      else:k.inputs[i].default_value=v
    return k.outputs[2]
  def noise(sc,scale,det=6):
    mp=N.new('ShaderNodeMapping');L.new(geo,mp.inputs[0]);mp.inputs['Scale'].default_value=sc;x=N.new('ShaderNodeTexNoise');L.new(mp.outputs[0],x.inputs[0]);x.inputs['Scale'].default_value=scale;x.inputs['Detail'].default_value=det;return x.outputs[0]
  def ramp(v,p0,c0,p1,c1):
    r=N.new('ShaderNodeValToRGB');L.new(v,r.inputs[0]);e=r.color_ramp.elements;e[0].position=p0;e[0].color=c0;e[1].position=p1;e[1].color=c1;return r.outputs[0]
  def bump(v,s,d=.05):
    x=N.new('ShaderNodeBump');x.inputs['Strength'].default_value=s;x.inputs['Distance'].default_value=d;L.new(v,x.inputs['Height']);L.new(x.outputs[0],q.inputs['Normal'])
  if kind=='wood':
    g=noise((1,1,.12),2.2,10);col=mix(1,col,ramp(g,.3,(.45,.4,.36,1),.7,(1.6,1.5,1.4,1)),'MULTIPLY');bump(g,.25)
  if kind in('leather','spine'):
    g=noise((1,1,1),9,8);w=noise((1,1,1),1.6,4);col=mix(1,col,ramp(w,.3,(.6,.6,.6,1),.75,(1.5,1.4,1.3,1)),'MULTIPLY');bump(g,.35)
  if kind=='pages': col=mix(1,col,ramp(noise((14,14,.3),3,2),.3,(.55,.5,.45,1),.7,(1.1,1.1,1.1,1)),'MULTIPLY')
  if kind=='spine':
    uv=N.new('ShaderNodeUVMap');uv.uv_map='sp';sx=N.new('ShaderNodeSeparateXYZ');L.new(uv.outputs[0],sx.inputs[0])
    def math_(op,x,y):
      k=N.new('ShaderNodeMath');k.operation=op
      for i,v in enumerate((x,y)):
        if hasattr(v,'node'):L.new(v,k.inputs[i])
        elif v is not None:k.inputs[i].default_value=v
      return k.outputs[0]
    v=sx.outputs[1];fl=math_('FLOOR',sx.outputs[0],None);fr=math_('SUBTRACT',sx.outputs[0],fl)
    gold=None
    for p in(.05,.075,.145,.175,.315,.345,.605,.635,.785,.815,.925,.95):
      d=math_('LESS_THAN',math_('ABSOLUTE',math_('SUBTRACT',v,p),None),.0055);gold=d if gold is None else math_('MAXIMUM',gold,d)
    # the title runs up the spine between the two middle bands
    im=N.new('ShaderNodeTexImage');im.image=bpy.data.images.load(OUT+'/titles.png');im.extension='CLIP';im.image.colorspace_settings.name='Non-Color'
    U_=math_('DIVIDE',math_('SUBTRACT',v,.36),.23);row=math_('DIVIDE',math_('ADD',fl,math_('DIVIDE',math_('SUBTRACT',fr,.12),.76)),24)
    cx=N.new('ShaderNodeCombineXYZ');L.new(U_,cx.inputs[0]);L.new(row,cx.inputs[1]);L.new(cx.outputs[0],im.inputs[0])
    inside=math_('MULTIPLY',math_('GREATER_THAN',fr,.14),math_('LESS_THAN',fr,.86));gold=math_('MAXIMUM',gold,math_('MULTIPLY',im.outputs[0],inside))
    wear=ramp(noise((1,1,1),5,4),.35,(.25,.25,.25,1),.6,(1,1,1,1));gf=math_('MULTIPLY',gold,wear)
    col=mix(gf,col,(.75,.47,.16,1));L.new(gf,q.inputs['Metallic'])
  L.new(col,q.inputs['Base Color']);return m
def room():
  w=mat('wall',(.045,.028,.02),.8);return [box(-85,85,F,F+62,-46,-45.2,w),box(-85,85,F-1.2,F-.2,-46,40,mat('under',(.1,.04,.016),.35))]
def floor():
  """The parquet and the rug that a high camera sees behind and beside the desk: one plane, x -75..75, z -38..18"""
  bpy.ops.mesh.primitive_plane_add(size=1,location=b(0,F,-10));o=bpy.context.object;o.scale=(150,56,1);bpy.ops.object.transform_apply(scale=True,location=True)
  m=mat('floor',(.1,.04,.016),.32);N=m.node_tree.nodes;L=m.node_tree.links;q=N['Principled BSDF'];tc=N.new('ShaderNodeTexCoord')
  def M(op,*v):
    k=N.new('ShaderNodeMath');k.operation=op
    for i,x in enumerate(v):
      if hasattr(x,'node'):L.new(x,k.inputs[i])
      else:k.inputs[i].default_value=x
    return k.outputs[0]
  def mix(f,x,y):
    k=N.new('ShaderNodeMix');k.data_type='RGBA'
    for v,i in((f,0),(x,6),(y,7)):
      if hasattr(v,'node'):L.new(v,k.inputs[i])
      else:k.inputs[i].default_value=v
    return k.outputs[2]
  p=N.new('ShaderNodeSeparateXYZ');L.new(tc.outputs['Object'],p.inputs[0]);x,y,_=p.outputs
  br=N.new('ShaderNodeTexBrick');L.new(tc.outputs['Object'],br.inputs[0])
  for k,v in{'Scale':1,'Brick Width':16,'Row Height':2.2,'Mortar Size':.035,'Bias':0}.items():br.inputs[k].default_value=v
  br.inputs['Color1'].default_value=(.15,.062,.026,1);br.inputs['Color2'].default_value=(.075,.03,.013,1);br.inputs['Mortar'].default_value=(.01,.004,.002,1)
  mp=N.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=(.35,5,1);L.new(tc.outputs['Object'],mp.inputs[0]);n=N.new('ShaderNodeTexNoise');n.inputs['Scale'].default_value=1.2;n.inputs['Detail'].default_value=8;L.new(mp.outputs[0],n.inputs[0])
  wood=mix(M('MULTIPLY',n.outputs[0],.55),br.outputs[0],(.03,.012,.005,1))
  # the rug: d is the distance in from its edge
  d=M('MINIMUM',M('SUBTRACT',33,M('ABSOLUTE',x)),M('SUBTRACT',18,M('ABSOLUTE',M('SUBTRACT',y,15))))
  def motif(size,ground,colours):
    """Diamonds one inside the other, repeated every `size` units, every other row shifted by half: (from, to, colour)"""
    out=ground
    for sh in(0,.5):
      u,v=[M('ABSOLUTE',M('SUBTRACT',M('FRACT',M('ADD',M('DIVIDE',c,size),sh)),.5)) for c in(x,y)]
      r=M('ADD',u,v)
      for lo,hi,c in colours:out=mix(M('MULTIPLY',M('GREATER_THAN',r,lo),M('LESS_THAN',r,hi)),out,c)
    return out
  gold=(.3,.17,.065,1);navy=(.018,.026,.05,1);cream=(.36,.27,.16,1);red=(.12,.012,.012,1);dark=(.05,.006,.008,1)
  field=motif(4.4,red,((.32,.36,gold),(.2,.28,navy),(.1,.17,gold),(-1,.06,cream)))
  border=motif(2.2,navy,((.3,.37,red),(.12,.24,gold),(-1,.08,dark)))
  band=lambda lo,hi:M('MULTIPLY',M('GREATER_THAN',d,lo),M('LESS_THAN',d,hi))
  rug=mix(M('LESS_THAN',d,3.4),field,border)
  for lo,hi in((.45,.7),(3.2,3.5)):rug=mix(band(lo,hi),rug,(.42,.25,.1,1))
  pile=N.new('ShaderNodeTexNoise');pile.inputs['Scale'].default_value=9;pile.inputs['Detail'].default_value=8;L.new(tc.outputs['Object'],pile.inputs[0])
  rug=mix(M('MULTIPLY',pile.outputs[0],.9),rug,(.02,.008,.006,1))
  on=M('GREATER_THAN',d,0);L.new(mix(on,wood,rug),q.inputs['Base Color']);L.new(M('ADD',.32,M('MULTIPLY',on,.6)),q.inputs['Roughness'])
  o.data.materials.clear();o.data.materials.append(m);o.name='floor';return o

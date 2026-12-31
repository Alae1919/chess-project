# The bake -> WebP the game reads (Blender saves a baked image already in sRGB values), scaled so the brightest useful value is 1
import bpy,sys,numpy as np
from PIL import Image
Q=84 if 'man' in sys.argv else 78
d,n,scale,size=sys.argv[-4],sys.argv[-3],float(sys.argv[-2]),int(sys.argv[-1])
im=bpy.data.images.load(f'{d}/{n}.exr');im.colorspace_settings.name='Non-Color';w,h=im.size;a=np.empty(w*h*4,np.float32);im.pixels.foreach_get(a);a=a.reshape(h,w,4)[::-1,:,:3]
print(n,'pct',[round(float(np.percentile(a[a.sum(2)>0].max(1),p)),3) for p in(50,90,99,99.8)])
x=np.clip(a/scale,0,1);s=x
Image.fromarray((s*255+.5).astype(np.uint8)).resize((size,size*h//w),Image.LANCZOS).save(f'{d}/{n}.webp',quality=Q,method=6)

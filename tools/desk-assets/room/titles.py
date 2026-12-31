from PIL import Image,ImageDraw,ImageFont
T="STRATEGY,ENDGAMES,THE KING,GAMBITS,OPENINGS,TACTICS,THE QUEEN,CHESS,MASTERS,PAWN PLAY,THE ROOK,ATTACK,DEFENCE,KNIGHTS,COMBINATIONS,TOURNAMENTS,THE BISHOP,ANALYSIS,CLASSICS,MEMOIRS,HISTORY,ATLAS,PHILOSOPHY,LETTERS".split(',')
im=Image.new('L',(768,24*64),0);d=ImageDraw.Draw(im)
import glob
f=[x for x in glob.glob('/usr/share/fonts/**/*.ttf',recursive=True) if 'Serif' in x and 'Bold' in x and 'Italic' not in x]
print(f[:2])
for i,t in enumerate(T):
  s=46
  while True:
    ft=ImageFont.truetype(f[0],s);w=d.textlength(t,font=ft)
    if w<700:break
    s-=2
  d.text(((768-w)/2,i*64+32),t,font=ft,fill=255,anchor='lm')
import os,sys
os.makedirs(sys.argv[1],exist_ok=True);im.save(sys.argv[1]+'/titles.png')

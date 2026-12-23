"""Draws the Pointlet logo. Needs numpy, scipy, pillow and fonttools[woff].
Run: python3 logo.py 1024 logo-1024
Add "square" for a full-bleed tile, for places that round the corners themselves (iOS)."""
import sys, pathlib, numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt as edt, gaussian_filter as blur
from scipy.spatial import cKDTree
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
FONT=str(pathlib.Path(__file__).resolve().parent.parent/'apps/site/fonts/FunnelDisplay-Variable.woff2')
OUT=int(sys.argv[1]); name=sys.argv[2]; SQUARE=sys.argv[3:]==['square']
N=OUT*2                                  # drawn at double size, halved at the end
A,H,R=.225,.62,0 if SQUARE else .115                      # the p's top-left corner sits at (A,A), exactly on the diagonal
PINK=np.array([245,47,134])/255          # --pink #f52f86
def outline():
    f=instantiateVariableFont(TTFont(FONT),{'wght':700}); g=f.getGlyphSet(); p=DecomposingRecordingPen(g); g['p'].draw(p); subs=[]; cur=[]
    for op,a in p.value:
        if op=='moveTo': cur=[a[0]]
        elif op=='lineTo': cur.append(a[0])
        elif op=='qCurveTo':
            s=cur[-1]
            for i in range(len(a)-1):
                c=a[i]; e=a[i+1] if i==len(a)-2 else ((c[0]+a[i+1][0])/2,(c[1]+a[i+1][1])/2)
                for t in np.linspace(0,1,48)[1:]: cur.append(((1-t)**2*s[0]+2*t*(1-t)*c[0]+t*t*e[0],(1-t)**2*s[1]+2*t*(1-t)*c[1]+t*t*e[1]))
                s=e
        elif op=='closePath': subs.append(cur)
    k=H/852; return [[(A+(x-27.2)*k,A+(600-y)*k) for x,y in s] for s in subs]   # 852 = full height, (27.2,600) = the flag's corner
O=outline(); im=Image.new('L',(N,N),0); d=ImageDraw.Draw(im)
for i,s in enumerate(O): d.polygon([(x*N-.5,y*N-.5) for x,y in s],fill=0 if i else 255)
m=np.asarray(im,float)/255
v,u=np.mgrid[0:N,0:N].astype(np.float32); u=(u+.5)/N; v=(v+.5)/N
def smooth(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
# light: a tall window reflected in the polish. q runs across the panes, r along them
q=(u+v)/2+.035*(u-v); r=u-v
pane=lambda lo,hi,s=.003,l=.16:smooth(lo-s,lo+s,q)*(1-smooth(hi-s,hi+s,q))*np.exp(-np.clip(hi-q,0,None)/l)
gloss=pane(-1,.605,l=.13)+.5*pane(.628,.652,l=.05)
gloss=np.clip(gloss,0,1)*(1-.30*smooth(-.9,.9,np.abs(r)*1.2-.2)); amb=np.clip(1-(u*.45+v*.95),0,1)**1.2
seam=np.clip((v-u)*N/np.sqrt(2)+.5,0,1)[...,None]           # 1 = below the diagonal = black
W=np.stack([.945-.055*smooth(.25,1.05,(u*.35+v*.75))]*3,-1)+np.array([0,0,.004]); W=W+(1-W)*np.clip(gloss*.95+amb*.55,0,1)[...,None]
K=np.stack([np.full_like(u,c) for c in (.030,.028,.034)],-1); K=K+(1-K)*(gloss*.26+amb*.085)[...,None]
stone=W*(1-seam)+K*seam
# the p: polished, with a thin chamfer that catches the light from the top left
pts=[]
for c in O:
    c=np.array(c+[c[0]]); g=np.hypot(*np.diff(c,axis=0).T)
    for i in range(len(g)): k=max(int(g[i]*N*2),1); pts.append(c[i]+(c[i+1]-c[i])*(np.arange(k)/k)[:,None])
near=(edt(m>.5)<.012*N)&(m>.5); inside=np.where(m>.5,1.,0.); inside[near]=cKDTree(np.concatenate(pts)).query(np.stack([u[near],v[near]],-1),workers=2)[0]
bev=.0070; hgt=blur(np.clip(inside/bev,0,1)*bev,N*.0013); gy,gx=np.gradient(hgt*N*.9); nz=1/np.sqrt(1+gx**2+gy**2)
L=np.array([-.50,-.68,.54]); L/=np.linalg.norm(L); rel=-gx*nz*L[0]-gy*nz*L[1]+nz*L[2]-L[2]
P=np.stack([np.full_like(u,c) for c in PINK],-1)*(1-.10*smooth(.35,.95,v))[...,None]; P=P+(1-P)*(gloss*.27+amb*.05)[...,None]
P=np.where(rel[...,None]>0,P+(1-P)*np.clip(rel*1.15,0,.75)[...,None],P*(1+np.clip(rel*.70,-.36,0))[...,None])
# the p mirrored in the polish just below its edges, then its contact shadow
K_=int(.125*N); refl=np.zeros_like(m)
for k in range(1,K_,2): refl=np.maximum(refl,np.vstack([np.zeros((k,N)),m[:-k]])*(1-k/K_)**2.0)
soft=blur(refl,(N*.004,N*.0045)); sharp=blur(refl,N*.0008); t=np.clip(refl*1.15-.1,0,1); refl=(sharp*t+soft*(1-t))[...,None]
sh=blur(np.roll(np.roll(m,int(.007*N),0),int(.004*N),1),N*.008); con=blur(m,N*.0035)
stone=stone*(1-(.26*sh+.14*con)[...,None]*.6)
stone=np.where(seam>.5,stone+(PINK-stone)*refl*.55,stone*(1-refl*.42*(1-np.array([1.,.45,.68]))))
mm=blur(m,.6)[...,None]; img=stone*(1-mm)+P*mm
# rounded tile with a thin polished rim
dx,dy=np.abs(u-.5)-(.5-R),np.abs(v-.5)-(.5-R); sd=np.hypot(np.maximum(dx,0),np.maximum(dy,0))+np.minimum(np.maximum(dx,dy),0)-R
alpha=np.ones_like(sd) if SQUARE else np.clip(-sd*N+.5,0,1); ed=np.exp(-(sd/.0045)**2)*(not SQUARE); gy,gx=np.gradient(sd); gl=np.hypot(gx,gy)+1e-9; lit=(gx/gl)*L[0]+(gy/gl)*L[1]
img=img+(1-img)*(ed*np.clip(lit,0,1)*.50)[...,None]; img=img*(1-(ed*np.clip(-lit,0,1)*.25)[...,None])*(1-(np.exp(-(sd/.0018)**2)*.14*(not SQUARE))[...,None])
out=np.dstack([np.clip(img,0,1)*alpha[...,None],alpha]).reshape(OUT,2,OUT,2,4).mean((1,3)); al=np.maximum(out[...,3:],1e-6)
# half a step of noise keeps the smooth gradients from banding
dith=np.random.default_rng(1).random((OUT,OUT,1))-.5
Image.fromarray(np.dstack([(out[...,:3]/al*255+.5+dith).clip(0,255),out[...,3:]*255+.5]).astype('uint8'),'RGBA').save(f'{name}.png')

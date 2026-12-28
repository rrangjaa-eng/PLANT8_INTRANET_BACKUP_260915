import subprocess,glob,os,sys
from PIL import Image
d=os.path.abspath(sys.argv[1]); os.chdir(d)  # 그림은 <출력 폴더>/rv/ 에
for f in ['plan','ceo','mgmt']:
    for x in glob.glob(f'rv/{f}-*'): os.remove(x)
    os.makedirs('rv',exist_ok=True)
    subprocess.run(['pdftoppm','-r','75','-png',f'{d}/manual-{f}.pdf',f'rv/{f}-p'])
    ps=sorted(glob.glob(f'rv/{f}-p*.png'))
    for i in range(0,len(ps),3):
        ims=[Image.open(p) for p in ps[i:i+3]]
        W=sum(im.size[0] for im in ims)+10*(len(ims)-1); H=max(im.size[1] for im in ims)
        s=Image.new('RGB',(W,H),'#888'); x=0
        for im in ims: s.paste(im,(x,0)); x+=im.size[0]+10
        s.save(f'rv/{f}-s{i//3}.png')
    print(f,len(ps))

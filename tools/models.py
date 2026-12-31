import torch,open_clip,re
import os; S=os.environ.get('TINYCLIP_DIR','.')+'/'   # φάκελος με τα .pt από github.com/wkcn/TinyCLIP-model-zoo/releases
def load(name,quick):
    s=torch.load(S+f'TinyCLIP-{name}.pt',map_location='cpu',weights_only=False); s=s.get('state_dict',s)
    s={re.sub(r'^(_image_encoder|_text_encoder|_logit_scale)\.','',k).replace('module.',''):v.float() for k,v in s.items()}
    w=s['visual.conv1.weight'].shape if 'visual.conv1.weight' in s else None
    vl=len({k.split('.')[3] for k in s if k.startswith('visual.transformer')}); tl=len({k.split('.')[2] for k in s if k.startswith('transformer')}); tw=s['ln_final.weight'].shape[0]
    m=open_clip.model.CLIP(512,dict(image_size=224,layers=vl,width=w[0],patch_size=w[2],head_width=64),dict(context_length=77,vocab_size=49408,width=tw,heads=tw//64,layers=tl),quick_gelu=quick)
    r=m.load_state_dict(s,strict=False); print(name,quick,r,flush=True); return m.eval()
def concepts():
    return [l.rstrip('\n').split('|') for l in open('/home/user/photo-groups/tools/concepts.txt') if l.strip() and l[0]!='#']
def text(m):
    tk=open_clip.tokenize; out=[]; own=[]
    T=['a photo of {}.','{}','a snapshot of {} taken with a phone.']
    with torch.no_grad():
        for i,(g,d,p) in enumerate(concepts()):
            for q in p.split(';'):
                q=re.sub(r'^a photo of ','',q); e=torch.nn.functional.normalize(m.encode_text(tk([t.format(q) for t in T])),dim=-1).mean(0); out.append(e/e.norm()); own.append(i)
    return torch.stack(out),own

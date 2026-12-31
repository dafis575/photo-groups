# Φτιάχνει το site/concepts.json από το concepts.txt (χρειάζεται τα βάρη του TinyCLIP, δες models.py)
import base64,json,sys,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from models import *
T,own=text(load('ViT-8M-16-Text-3M-YFCC15M',False)); k=float(T.abs().max())/127
json.dump({'concepts':[c[:2] for c in concepts()],'own':own,'scale':k,'vec':base64.b64encode((T/k).round().to(torch.int8).numpy().tobytes()).decode()},open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'../site/concepts.json'),'w'),ensure_ascii=False)

import sys; sys.path.insert(0,'.'); from models import *; import onnx, onnxruntime as o, numpy as np, warnings, os; warnings.filterwarnings('ignore'); torch.set_num_threads(1)
m=load('ViT-8M-16-Text-3M-YFCC15M',False)
class V(torch.nn.Module):   # δέχεται εικονοστοιχεία 0..255 RGB
    def __init__(s): super().__init__(); s.v=m.visual; s.register_buffer('a',torch.tensor([.48145466,.4578275,.40821073]).view(1,3,1,1)*255); s.register_buffer('b',torch.tensor([.26862954,.26130258,.27577711]).view(1,3,1,1)*255)
    def forward(s,x): f=s.v((x-s.a)/s.b); return f/f.norm(dim=-1,keepdim=True)
torch.backends.mha.set_fastpath_enabled(False)
torch.onnx.export(V().eval(),torch.zeros(1,3,224,224),'clip.onnx',input_names=['x'],output_names=['f'],opset_version=17,dynamo=False)
from onnxruntime.quantization import quantize_dynamic,QuantType
quantize_dynamic('clip.onnx','clip8.onnx',weight_type=QuantType.QUInt8,op_types_to_quantize=['MatMul','Gemm'],per_channel=False)
quantize_dynamic('clip.onnx','clip8s.onnx',weight_type=QuantType.QInt8,op_types_to_quantize=['MatMul','Gemm'],per_channel=True)
for f in ('clip.onnx','clip8.onnx','clip8s.onnx'): print(f,os.path.getsize(f)/1e6)

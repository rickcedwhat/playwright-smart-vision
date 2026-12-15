"""Recognition only. Read one PNG per line, return one JSON string."""
import base64
import json
import sys

from rapidocr import RapidOCR

reader = RapidOCR(params={
    "Global.use_det": False,
    "Global.use_cls": False,
    "EngineConfig.onnxruntime.intra_op_num_threads": 2,
    "EngineConfig.onnxruntime.inter_op_num_threads": 1,
})
for line in sys.stdin.buffer:
    output = reader(base64.b64decode(line.strip(), validate=True))
    print(json.dumps(" ".join(output.txts or ())), flush=True)

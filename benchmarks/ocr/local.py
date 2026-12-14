"""One isolated process per optional provider. No expected strings or hit regions."""
import hashlib
import json
import resource
import sys
import time
from importlib.metadata import version
from pathlib import Path

start = time.perf_counter()
name = sys.argv[1]
jobs, repeats = json.load(sys.stdin)
if name == "mirage":
    import cactus
    from huggingface_hub import hf_hub_download

    weights = hf_hub_download("Cactus-Compute/mirage", "mirage.cact",
                              revision="76c1e9e53381aca8fc3843c636216c96ff220122")
    engine = cactus.Mirage(weights=weights)
    models = [Path(weights)]
    packages = ["cactus-compute", "pillow"]

    def recognize(data, w, h):
        output = engine.describe(data, max_text_lines=96)

        def region(row, key):
            box = [round(v * scale / 1000) for v, scale in zip(row["bbox"], [w, h, w, h])]
            return [row[key], *box]

        return {"text": [region(t, "string") for t in output["text"]],
                "objects": [region(o, "name") for o in output["objects"] if "bbox" in o]}
elif name in ("rapid", "reader"):
    import rapidocr
    import numpy as np

    locate = name == "rapid"
    engine = rapidocr.RapidOCR(params={"Global.return_word_box": locate,
                                        "Global.use_det": locate,
                                        "Global.use_cls": locate,
                                        "EngineConfig.onnxruntime.intra_op_num_threads": 2,
                                        "EngineConfig.onnxruntime.inter_op_num_threads": 1})
    models = sorted((Path(rapidocr.__file__).parent / "models").glob("*.onnx"))
    packages = ["rapidocr", "onnxruntime", "pillow"]

    def recognize(data, w, h):
        output = engine(data)
        if not locate:
            return {"value": " ".join(output.txts or ())}
        rows = []
        if output.txts:
            for text, points in zip(output.txts, output.boxes):
                rows.append([text, *points.min(axis=0).tolist(), *points.max(axis=0).tolist()])
        words = []
        for line in output.word_results or ():
            for text, _, corners in line:
                points = np.array(corners)
                words.append([text, *points.min(axis=0).tolist(), *points.max(axis=0).tolist()])
        return {"text": rows, "words": words}
else:
    raise ValueError(name)

result = {"loadMs": round(1000 * (time.perf_counter() - start)),
          "versions": {p: version(p) for p in packages} | {"python": sys.version.split()[0]},
          "models": {p.name: [p.stat().st_size, hashlib.sha256(p.read_bytes()).hexdigest()] for p in models},
          "frames": {}}


def peak():
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss /
                 (1048576 if sys.platform == "darwin" else 1024))


result["peakByFrame"] = {}
for job in jobs:
    data = Path(job["file"]).read_bytes()
    runs = []
    for index in range(repeats + 1):
        start = time.perf_counter()
        answer = recognize(data, job["width"], job["height"])
        runs.append([round(1000 * (time.perf_counter() - start), 2), answer])
    result["frames"][job["id"]] = runs
    result["peakByFrame"][job["id"]] = peak()
result["peakMiB"] = peak()
print(json.dumps(result))

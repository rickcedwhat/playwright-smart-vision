"""Read one PNG per line and return a JSON string or source-pixel words."""
import base64
import json
import sys

from rapidocr import RapidOCR


def engine(locate, cap=True):
    params = {
        "Global.use_det": locate,
        "Global.use_cls": locate,
        "Global.return_word_box": locate,
        "EngineConfig.onnxruntime.intra_op_num_threads": 2,
        "EngineConfig.onnxruntime.inter_op_num_threads": 1,
    }
    if locate and cap:
        # Avoid enlarging small fields to a minimum short side.
        params.update({"Det.limit_type": "max", "Det.limit_side_len": 1200})
    return RapidOCR(params=params)


def words(output):
    for line in output.word_results or ():
        for text, score, corners in line:
            xs, ys = zip(*corners)
            yield dict(text=text, confidence=float(score) * 100,
                       x=int(min(xs)), y=int(min(ys)),
                       width=int(max(xs) - min(xs)), height=int(max(ys) - min(ys)))


if __name__ == "__main__":
    locate = sys.argv[1:] == ["words"]
    reader = engine(locate)
    for line in sys.stdin.buffer:
        result = reader(base64.b64decode(line.strip(), validate=True))
        answer = list(words(result)) if locate else " ".join(result.txts or ())
        print(json.dumps(answer, allow_nan=False), flush=True)

"""Run once per mode in a fresh process. Report high-water RSS, not live heap."""
import resource
import statistics
import sys
import time
from pathlib import Path
from rapid import engine, words

root = Path(__file__).resolve().parents[3]
theme = root / 'benchmarks/results/inventory-maintenance/theme'
fixtures = root / 'packages/core/tests/fixtures'
inventory = theme / 'reference-inventory-gold.png'
reader = engine(True, cap=sys.argv[1] == 'capped')
for path, count, target in [
    (inventory, 15, 'LT240'),
    (fixtures / 'crm-save-ocr.png', 3, 'Save'),
    (theme / 'stock-24.png', 3, 'LT240'),
    (theme / 'stock-0.png', 3, 'LT240'),
    (root / 'packages/demo-app/review/dropdowns-menu.png', 3, 'Email'),
    (fixtures / 'crm-active-checkbox/checked.png', 3, 'Active'),
    (fixtures / 'crm-active-checkbox/unchecked.png', 3, 'Active'),
    (inventory, 10, 'LT240'),
]:
    data = path.read_bytes()
    durations, hits = [], []
    for _ in range(count):
        started = time.perf_counter()
        boxes = list(words(reader(data)))
        durations.append((time.perf_counter() - started) * 1000)
        hits.append(sum(box['text'] == target for box in boxes))
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    mib = peak / (1048576 if sys.platform == 'darwin' else 1024)
    print(path.name, count, target, set(hits), round(statistics.median(durations)), round(mib), flush=True)

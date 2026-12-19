"""Derive longitudinal slice readings from the assets already displayed in YK2+244."""
from pathlib import Path
import json
import math
import hashlib

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public/data"
TSP = DATA / "tsp_actual"
TEM = DATA / "geophysical_tem"
FUSED = DATA / "geophysical_grade"


def unpack(path, shape):
    nx, ny, nz = shape
    image = np.asarray(Image.open(path).convert("L"))
    columns = math.ceil(math.sqrt(nz * ny / nx)) if path.parent == TSP else math.ceil(math.sqrt(nz))
    return np.stack([image[(z // columns) * ny:(z // columns + 1) * ny,
                           (z % columns) * nx:(z % columns + 1) * nx] for z in range(nz)])


def counts(volume, codes, axis):
    return np.stack([np.count_nonzero(volume == code, axis=axis) for code in codes], axis=1)


def main():
    tsp_meta = json.loads((TSP / "metadata.json").read_text(encoding="utf-8"))
    tem_meta = json.loads((TEM / "metadata.json").read_text(encoding="utf-8"))
    channels = tsp_meta["channels"]
    shape = channels["vp"]["shape"]
    paths = [TSP / "metadata.json", TEM / "metadata.json"]

    def tsp_atlas(name):
        path = DATA.parent / channels[name]["textureUrl"].split("?")[0].lstrip("/")
        paths.append(path)
        return unpack(path, shape)

    def tsp_values(name):
        low, high = channels[name]["valueRange"]
        return low + tsp_atlas(name).astype(np.float64) * (high - low) / 255

    vp = tsp_values("vp").mean(axis=(0, 2))
    vs = tsp_values("vs").mean(axis=(0, 2))
    ratio = tsp_values("ratio").mean(axis=(0, 2))
    anomaly = np.percentile(tsp_values("anomaly"), 90, axis=(0, 2))
    integrity = counts(tsp_atlas("integrity"), [0, 64, 128, 191, 255], (0, 2))
    hardness = counts(tsp_atlas("hardness"), [0, 64, 128, 191, 255], (0, 2))
    total = shape[0] * shape[2]
    if not np.all(integrity.sum(axis=1) == total) or not np.all(hardness.sum(axis=1) == total):
        raise ValueError("Unexpected TSP class encoding")
    tsp = [dict(station=round(2244 + 100 * i / (shape[1] - 1), 4), count=total,
                vp=round(float(vp[i]), 2), vs=round(float(vs[i]), 2), ratio=round(float(ratio[i]), 4),
                anomalyP90=round(float(anomaly[i]), 4), integrity=integrity[i].tolist(), hardness=hardness[i].tolist())
           for i in range(shape[1])]

    raw_path = ROOT / "data/tem_voxel_full.csv"
    paths.append(raw_path)
    raw = np.loadtxt(raw_path, delimiter=",", skiprows=1, dtype=np.float64)
    axes = [np.unique(raw[:, i]) for i in range(3)]
    shape = [len(axis) for axis in axes]
    if shape != tem_meta["shape"] or len(raw) != math.prod(shape):
        raise ValueError("TEM source grid differs from displayed atlas")
    indices = tuple(np.searchsorted(axis, raw[:, i]) for i, axis in enumerate(axes))
    values = np.empty(shape)
    values[indices] = raw[:, 3]
    threshold = tem_meta["water"]["threshold"]
    water_path = TEM / "water_volume.png"
    paths.append(water_path)
    water = unpack(water_path, shape)
    if not np.array_equal(water.transpose(2, 1, 0) == 255, values < threshold):
        raise ValueError("TEM low-resistivity atlas differs from thresholded raw data")
    # GeoModelController reverses TEM X and Y. Fused volume uses forward X.
    start, end = 2244 - 2.797, 2244 + 58.545
    tem = []
    for i in range(shape[0] - 1, -1, -1):
        section = values[i]
        tem.append(dict(station=round(end - (end - start) * i / (shape[0] - 1), 4), count=int(section.size),
                        mean=round(float(section.mean()), 3), min=round(float(section.min()), 3),
                        max=round(float(section.max()), 3), low=int(np.count_nonzero(section < threshold))))

    fused_path = FUSED / "fused_rock_grade_2345_volume.png"
    paths.append(fused_path)
    fused_counts = counts(unpack(fused_path, shape), [0, 64, 128, 192, 255], (0, 1))
    if not np.all(fused_counts.sum(axis=1) == shape[1] * shape[2]):
        raise ValueError("Unexpected fused-grade class encoding")
    fused = [dict(station=round(start + (end - start) * i / (shape[0] - 1), 4), counts=fused_counts[i].tolist())
             for i in range(shape[0])]
    output = DATA / "rock/yk2244-geology-slices.json"
    result = dict(schema=1, anchor=2244, threshold=threshold, tsp=tsp, tem=tem, fused=fused,
                  source={str(path.relative_to(ROOT)).replace("\\", "/"): hashlib.sha256(path.read_bytes()).hexdigest() for path in paths},
                  basis="TSP quantized displayed atlas slices (including filled voxels); TEM raw grid and matching low-resistivity atlas; fused displayed grade classes. Independent display registration.")
    output.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{output.name}: {len(tsp)} TSP, {len(tem)} TEM, {len(fused)} fused slices; {output.stat().st_size} bytes")


if __name__ == "__main__":
    main()

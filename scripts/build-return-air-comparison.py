"""Compare return-air dilution of a prescribed initial concentration profile."""
from __future__ import annotations

import json
import math
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/data/ventilation/yk4000-return-air-comparison.json"
FACE = 4000
LENGTH = 300
AREA = 75
DIFFUSIVITY = 3.0
DT = .5
SAMPLE_STEP_S = 10
DURATION_S = 1800
FLOW = {"baseline": 40, "increased": 70}
# Illustrative initial concentrations in mg/m³ and first-order deposition (1/s).
MATERIALS = {
    "co": (80, 0),
    "no2": (35, 0),
    "dust": (20, .0015),
}


def concentration_profile(distance: float, initial_mg: float) -> float:
    if distance <= 45:
        return initial_mg
    return initial_mg * max(0, (110 - distance) / 65)


def integrate(cell_size: int, flow_m3s: float, initial_mg: float, loss_per_s: float):
    count = LENGTH // cell_size
    distance = [(i + .5) * cell_size for i in range(count)]
    conc = [concentration_profile(x, initial_mg) for x in distance]
    cell_volume = AREA * cell_size
    velocity = flow_m3s / AREA
    diffusion_velocity = DIFFUSIVITY / cell_size
    if DT * (velocity + 2 * diffusion_velocity) / cell_size > 1:
        raise ValueError("Finite-volume step would violate positivity")
    samples = [conc[:]]
    max_residual = 0.
    retain = math.exp(-loss_per_s * DT)
    for step in range(1, round(DURATION_S / DT) + 1):
        # At x=0 the prescribed inflow is clean. At x=L only advective outflow leaves.
        flux = [0.] + [
            velocity * left - diffusion_velocity * (right - left)
            for left, right in zip(conc, conc[1:])
        ] + [velocity * conc[-1]]
        transported = [c + DT / cell_size * (a - b) for c, a, b in zip(conc, flux, flux[1:])]
        remaining = [c * retain for c in transported]
        lost_boundary = flux[-1] * AREA * DT
        deposited = cell_volume * (1 - retain) * sum(transported)
        residual = abs(cell_volume * (sum(conc) - sum(remaining)) - (lost_boundary + deposited))
        max_residual = max(max_residual, residual)
        if min(remaining) < -1e-10 or max(remaining) > initial_mg + 1e-9:
            raise ValueError("Concentration left physical bounds")
        conc = remaining
        if step % round(SAMPLE_STEP_S / DT) == 0:
            samples.append(conc[:])
    return {"sites": [FACE - x for x in distance], "samples": samples, "maxResidualMg": max_residual}


def main():
    times = list(range(0, DURATION_S + 1, SAMPLE_STEP_S))
    output = {}
    checks = {}
    for key, (initial, deposition) in MATERIALS.items():
        output[key] = {}
        checks[key] = {}
        for mode, flow in FLOW.items():
            standard = integrate(5, flow, initial, deposition)
            fine = integrate(2, flow, initial, deposition)
            if max(standard["maxResidualMg"], fine["maxResidualMg"]) > 1e-5:
                raise ValueError("Discrete mass conservation check failed")
            at = times.index(240)
            total = AREA*5*sum(standard["samples"][at])
            refined = AREA*2*sum(fine["samples"][at])
            diff = abs(total - refined) / (AREA * LENGTH * initial)
            if diff > .025:
                raise ValueError("Error of retained mass relative to a uniformly loaded section is too high")
            output[key][mode] = [[round(v, 5) for v in sample] for sample in standard["samples"]]
            checks[key][mode] = {"maxMassResidualMg": standard["maxResidualMg"], "normalizedMeshDifferenceAt240s": diff}
    result = {
        "schema": 1, "kind": "return-air-dilution-demo", "unit": "mg/m³",
        "face": FACE, "direction": "decreasing-yk-return",
        "range": [FACE - LENGTH, FACE], "sites": standard["sites"], "seconds": times, "flow": FLOW,
        "inputs": {"areaM2": AREA, "cellM": 5, "timeStepS": DT, "diffusivityM2s": DIFFUSIVITY,
                   "initialProfile": "prescribed plateau to 45 m; linear decline to zero at 110 m",
                   "materialInputs": {key: {"initialMgM3": initial, "depositionPerS": loss}
                                      for key, (initial, loss) in MATERIALS.items()}},
        "checks": checks, "samples": output,
    }
    OUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(checks)
    for key, modes in output.items():
        print(key, [(mode, max(frames[times.index(180)])) for mode, frames in modes.items()])


if __name__ == "__main__":
    main()

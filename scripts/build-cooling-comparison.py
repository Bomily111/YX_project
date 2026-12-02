"""Demonstrate the isolated air-side temperature effect of a fixed cooling terminal."""
from __future__ import annotations

import json
from math import exp
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public/data/ventilation/yk4000-cooling-comparison.json"
START, END = 3900, 4000
STATION = 3978
COIL_START, COIL_END = 3976, 3980
COIL_ON_SECONDS = 20
WALL_C, INLET_C, INITIAL_C, COIL_MIN_C = 45, 20, 33, 17
DENSITY = 1.17
SPECIFIC_HEAT = 1006
SECTION_AREA = 75
AIRFLOW = 70
PERIMETER = 34
CONVECTION = 7
COIL_WATTS = 180000
DT = 0.1
SAMPLES = [0, 20, 40, 60, 90, 120, 180, 240]


def simulate(cell_size, cooling):
    cells = (END - START) // cell_size
    sites = [START + (i + .5) * cell_size for i in range(cells)]
    heat_per_kelvin = DENSITY * SPECIFIC_HEAT * SECTION_AREA * cell_size
    courant = AIRFLOW * DT / (SECTION_AREA * cell_size)
    wall_factor = exp(-CONVECTION * PERIMETER * DT / (DENSITY * SPECIFIC_HEAT * SECTION_AREA))
    terminal = [i for i, site in enumerate(sites) if COIL_START <= site < COIL_END]
    if not 0 < courant <= 1 or not terminal:
        raise ValueError("Time step or terminal cell coverage is invalid")

    temperature = [float(INITIAL_C)] * cells
    frames = {0: temperature[:]}
    cumulative_extracted = 0
    max_energy_residual = 0
    sample_steps = {round(t / DT): t for t in SAMPLES}
    for step in range(1, round(SAMPLES[-1] / DT) + 1):
        incoming = [INLET_C] + temperature[:-1]
        advected = [t + courant * (upstream - t) for t, upstream in zip(temperature, incoming)]
        warmed = [WALL_C - (WALL_C - t) * wall_factor for t in advected]
        extracted = 0
        previous_outlet = temperature[-1]
        before_sum = sum(temperature)
        wall_joules = heat_per_kelvin * (sum(warmed) - sum(advected))
        if cooling and (step - 1) * DT >= COIL_ON_SECONDS:
            for i in terminal:
                drop = max(0, min(warmed[i] - COIL_MIN_C, COIL_WATTS * DT / (len(terminal) * heat_per_kelvin)))
                warmed[i] -= drop
                extracted += drop * heat_per_kelvin
        temperature = warmed
        net_transport = DENSITY * SPECIFIC_HEAT * AIRFLOW * DT * (INLET_C - previous_outlet)
        residual = abs(heat_per_kelvin * (sum(temperature) - before_sum) - (wall_joules + net_transport - extracted))
        max_energy_residual = max(residual, max_energy_residual)
        cumulative_extracted += extracted
        if step in sample_steps:
            frames[sample_steps[step]] = temperature[:]
    return sites, frames, max_energy_residual, cumulative_extracted


def main():
    sites, pure, pure_residual, _ = simulate(2, False)
    _, cooling, cooling_residual, energy = simulate(2, True)
    _, pure_fine, _, _ = simulate(1, False)
    _, cooling_fine, _, _ = simulate(1, True)
    if pure[COIL_ON_SECONDS] != cooling[COIL_ON_SECONDS]:
        raise ValueError("Cases must match before the terminal starts")
    if any(c > p + 1e-9 for t in SAMPLES for c, p in zip(cooling[t], pure[t])):
        raise ValueError("The terminal added sensible heat")
    residual = max(pure_residual, cooling_residual)
    if residual > 1e-3 or energy > (SAMPLES[-1] - COIL_ON_SECONDS) * COIL_WATTS + 1:
        raise ValueError("Discrete energy balance or capacity bound failed")
    outlet_delta = pure[SAMPLES[-1]][-1] - cooling[SAMPLES[-1]][-1]
    fine_delta = pure_fine[SAMPLES[-1]][-1] - cooling_fine[SAMPLES[-1]][-1]
    if abs(outlet_delta - fine_delta) > .08:
        raise ValueError("Face-side cooling comparison is sensitive to the mesh")
    result = {
        "schema": 1,
        "basis": "paired-sensible-heat-demo",
        "direction": "increasing-yk-supply",
        "range": [START, END],
        "station": STATION,
        "sampleSites": sites,
        "temperatureRangeC": [17, 35],
        "inputs": {
            "wallC": WALL_C, "inletC": INLET_C, "initialC": INITIAL_C, "minimumCoilAirC": COIL_MIN_C,
            "airDensityKgM3": DENSITY, "specificHeatJkgK": SPECIFIC_HEAT, "airflowM3s": AIRFLOW,
            "sectionM2": SECTION_AREA, "perimeterM": PERIMETER, "wallConvectionWm2K": CONVECTION,
            "coilKW": COIL_WATTS / 1000, "coilStartsS": COIL_ON_SECONDS, "coilRange": [COIL_START, COIL_END],
            "timeStepS": DT, "cellM": 2,
        },
        "checks": {
            "energyResidualMaxJ": residual,
            "coolingExtractedMJ": energy / 1e6,
            "refinedGridFaceDeltaDifferenceC": abs(outlet_delta - fine_delta),
        },
        "frames": [
            {"seconds": t, "ventilationC": [round(v, 4) for v in pure[t]], "cooledC": [round(v, 4) for v in cooling[t]]}
            for t in SAMPLES
        ],
    }
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print("face-side temperatures at", SAMPLES[-1], "s:", pure[SAMPLES[-1]][-1], cooling[SAMPLES[-1]][-1])
    print(result["checks"])


if __name__ == "__main__":
    main()

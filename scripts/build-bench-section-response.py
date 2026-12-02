"""Solve two illustrative plane-strain excavation steps for a fixed YK section."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve
import triangle


ROOT = Path(__file__).resolve().parents[1]
NORMAL_SECTIONS = ROOT / "src/modules/face-sketch/tunnel-normal-sections.json"
CAVITY = ROOT / "src/modules/rock/three-bench-cavity.json"
BENCH = ROOT / "src/modules/rock/three-bench.metadata.json"
IVB_THICKNESS = ROOT / "public/support-modeler/outputs/multi_support/ZZ-IVb_parameter_inventory.json"
VA_THICKNESS = ROOT / "public/support-modeler/outputs/primary_support/ZZ-Va_primary_support_parameters.json"
OUTPUT = ROOT / "public/data/rock/yk2250-bench-response.json"
STATION = 2250
FRAME_RADIUS = 55.0
ROCK_E_MPA = 6500.0
ROCK_NU = 0.25
INITIAL_MPA = np.array([-1.2, -2.0, 0.0])
LINING_E_MPA = 20000.0
LINING_NU = 0.20
UPPER, MIDDLE, LOWER, ROCK = 1, 2, 3, 4
ROCK_DOMAIN = (-16.0, 16.0, -10.0, 13.0)


def support_thickness_cases():
    ivb = json.loads(IVB_THICKNESS.read_text(encoding="utf-8-sig"))
    va = json.loads(VA_THICKNESS.read_text(encoding="utf-8-sig"))
    thickness_ivb = ivb["components"]["primary_concrete"]["parameters"]["thickness_mm"]
    if ivb["support_type"] != "ZZ-IVb" or thickness_ivb["status"] != "CONFIRMED" or thickness_ivb["unit"] != "mm":
        raise ValueError("ZZ-IVb shotcrete thickness has no confirmed source parameter")
    if va["support_type"] != "ZZ-Va" or va["status"] != "PRIMARY_SUPPORT_CONCRETE_IMPLEMENTED" or not va["sources"]:
        raise ValueError("ZZ-Va shotcrete thickness has no confirmed source parameter")
    sources = [("ivb-arch", "ZZ-IVb", thickness_ivb["value"], IVB_THICKNESS),
               ("va-arch", "ZZ-Va", va["total_thickness_mm"], VA_THICKNESS)]
    if any(not 0 < thickness < 1000 for _, _, thickness, _ in sources):
        raise ValueError("Invalid arch membrane thickness")
    return [
        {"id": key, "template": template, "thicknessMm": thickness,
         "source": "/" + path.relative_to(ROOT / "public").as_posix()}
        for key, template, thickness, path in sources
    ]


def section_contour():
    source = np.array(json.loads(NORMAL_SECTIONS.read_text(encoding="utf-8"))["sections"][0]["outline"])
    cavity = json.loads(CAVITY.read_text(encoding="utf-8"))
    levels = json.loads(BENCH.read_text(encoding="utf-8"))["elevations"]
    source[:, 0] *= cavity["halfWidthM"] / np.max(np.abs(source[:, 0]))
    z = source[:, 1].copy()
    source[:, 1] *= np.where(z < 0, cavity["floorM"] / np.min(z), cavity["crownM"] / np.max(z))
    base, crown = cavity["floorM"] + 0.002, cavity["crownM"] - 0.002
    lower_top, middle_top = levels[1:3]
    heights = np.unique(np.r_[np.linspace(base, lower_top, 17), np.linspace(lower_top, middle_top, 11),
                              np.linspace(middle_top, crown, 22)])
    left, right = [], []
    after = np.roll(source, -1, axis=0)
    for h in heights:
        crosses = (source[:, 1] < h) != (after[:, 1] < h)
        a, b = source[crosses], after[crosses]
        intersections = a[:, 0] + (b[:, 0] - a[:, 0]) * (h - a[:, 1]) / (b[:, 1] - a[:, 1])
        left.append([float(min(intersections)), float(h)])
        right.append([float(max(intersections)), float(h)])
    return np.array(left + right[::-1]), [float(lower_top), float(middle_top)]


def make_mesh(max_area):
    outline, cuts = section_contour()
    far = FRAME_RADIUS
    corners = np.array([[-far, -far], [far, -far], [far, far], [-far, far]])
    points = np.vstack([corners, outline])
    outline_indices = np.arange(4, len(points))
    segments = [[i, (i + 1) % 4] for i in range(4)]
    markers = [1] * 4
    for a, b in zip(outline_indices, np.roll(outline_indices, -1)):
        segments.append([a, b])
        markers.append(3 if min(points[a, 1], points[b, 1]) >= cuts[1] else 2)
    for cut in cuts:
        endpoints = np.flatnonzero(points[:, 1] == cut)
        if len(endpoints) != 2:
            raise ValueError("Bench level must meet the outline at two points")
        segments.append(endpoints.tolist())
        markers.append(4)
    meshed = triangle.triangulate({
        "vertices": points, "segments": segments, "segment_markers": markers,
        "regions": [[0, 4.5, UPPER, max_area], [0, 1.2, MIDDLE, max_area],
                    [0, -1.8, LOWER, max_area], [20, 20, ROCK, max_area]],
    }, f"pq27Aa{max_area}")
    material = meshed["triangle_attributes"].ravel().astype(int)
    if set(material) != {UPPER, MIDDLE, LOWER, ROCK}:
        raise ValueError("Triangulation did not preserve the complete bench partition")
    return meshed, material, outline, cuts


def element_operators(points, elements):
    a, b, c = points[elements].transpose(1, 0, 2)
    determinant = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    if np.any(determinant <= 0):
        raise ValueError("Nonpositive oriented mesh triangle")
    dx = np.stack([b[:, 1] - c[:, 1], c[:, 1] - a[:, 1], a[:, 1] - b[:, 1]], axis=1) / determinant[:, None]
    dz = np.stack([c[:, 0] - b[:, 0], a[:, 0] - c[:, 0], b[:, 0] - a[:, 0]], axis=1) / determinant[:, None]
    strain = np.zeros((len(elements), 3, 6))
    strain[:, 0, ::2] = dx
    strain[:, 1, 1::2] = dz
    strain[:, 2, ::2] = dz
    strain[:, 2, 1::2] = dx
    nu = ROCK_NU
    elastic = ROCK_E_MPA / ((1 + nu) * (1 - 2 * nu)) * np.array([
        [1 - nu, nu, 0], [nu, 1 - nu, 0], [0, 0, (1 - 2 * nu) / 2],
    ])
    return determinant / 2, strain, elastic


def scatter(dof, local, n):
    rows = np.broadcast_to(dof[:, :, None], local.shape)
    cols = np.broadcast_to(dof[:, None, :], local.shape)
    return coo_matrix((local.ravel(), (rows.ravel(), cols.ravel())), shape=(n, n)).tocsr()


def solve_case(max_area, thickness_cases):
    mesh, material, outline, cuts = make_mesh(max_area)
    points, elements = mesh["vertices"], mesh["triangles"]
    dof = (2 * elements[:, :, None] + np.array([0, 1])).reshape(-1, 6)
    area, strain, elastic = element_operators(points, elements)
    n = 2 * len(points)
    element_stiffness = np.einsum("eni,nm,emj,e->eij", strain, elastic, strain, area)
    initial_force = np.einsum("eni,n,e->ei", strain, INITIAL_MPA, area)
    lining = mesh["segments"][mesh["segment_markers"].ravel() == 3]
    lining_dof = (2 * lining[:, :, None] + np.array([0, 1])).reshape(-1, 4)
    tangent = points[lining[:, 1]] - points[lining[:, 0]]
    length = np.linalg.norm(tangent, axis=1)
    direction = tangent / length[:, None]
    transform = np.hstack([-direction, direction])
    extensional = LINING_E_MPA / (1 - LINING_NU**2)
    arch_per_metre = scatter(lining_dof, np.einsum("ei,ej,e->eij", transform, transform, extensional / length), n)
    far_nodes = np.unique(mesh["segments"][mesh["segment_markers"].ravel() == 1])
    restrained = (2 * far_nodes[:, None] + [0, 1]).ravel()

    def equilibrium(deleted, arch=None, stress_free=None):
        keep = ~np.isin(material, deleted)
        k = scatter(dof[keep], element_stiffness[keep], n)
        load = np.bincount(dof[~keep].ravel(), weights=initial_force[~keep].ravel(), minlength=n)
        if stress_free is not None:
            k += arch
            load += arch @ stress_free
        free = np.setdiff1d(np.unique(dof[keep]), restrained)
        displacement = np.zeros(n)
        displacement[free] = spsolve(k[free][:, free], load[free])
        residual = np.linalg.norm((k @ displacement - load)[free]) / max(np.linalg.norm(load[free]), 1e-12)
        if not np.all(np.isfinite(displacement)) or residual > 1e-8:
            raise ValueError(f"Invalid equilibrium residual {residual:g}")
        stress = np.einsum("nm,emi,ei->en", elastic, strain, displacement[dof]) + INITIAL_MPA
        return keep, displacement, stress, float(residual)

    first = equilibrium([UPPER])
    crown = max(np.unique(lining), key=lambda i: (points[i, 1], -abs(points[i, 0])))
    centroid = points[elements].mean(axis=1)
    shoulder_x = max(outline[np.isclose(outline[:, 1], cuts[1]), 0])
    shoulder = np.array([shoulder_x + 1.25, cuts[1] + 0.35])
    patch = (np.linalg.norm(centroid - shoulder, axis=1) <= 1.0) & (material == ROCK)
    if np.count_nonzero(patch) < 4:
        raise ValueError("The rock-side reference patch needs more than three triangles")

    def observation(result):
        _, u, stress, residual = result
        return {
            "crownSettlementMm": -float(u[2 * crown + 1]) * 1000,
            "rightSpringlineRockSigmaZMPa": float(np.average(stress[patch, 1], weights=area[patch])),
            "relativeResidual": residual,
        }

    states = {}
    for case in thickness_cases:
        arch = arch_per_metre * (case["thicknessMm"] / 1000)
        installed = equilibrium([UPPER], arch, first[1])
        middle = equilibrium([UPPER, MIDDLE], arch, first[1])
        if not np.allclose(installed[1], first[1], atol=1e-10):
            raise ValueError("Stress-free arch installation changed the displacement state")
        states[case["id"]] = [(installed, observation(installed)), (middle, observation(middle))]
    return {
        "points": points, "elems": elements, "outline": outline, "cuts": cuts, "lining": lining,
        "material": material, "states": states, "crown": points[crown], "patch": shoulder,
    }


def main():
    cases = support_thickness_cases()
    coarse = solve_case(.38, cases)
    fine = solve_case(.16, cases)
    points, elements, material = fine["points"], fine["elems"], fine["material"]
    xmin, xmax, zmin, zmax = ROCK_DOMAIN
    show = ((points[elements, 0] >= xmin) & (points[elements, 0] <= xmax) &
            (points[elements, 1] >= zmin) & (points[elements, 1] <= zmax)).all(axis=1)
    vertices = np.unique(elements[show])
    compressed = np.full(len(points), -1, dtype=int)
    compressed[vertices] = np.arange(len(vertices))
    schemes = []
    refinement = []
    for case in cases:
        stages = []
        coarse_states = coarse["states"][case["id"]]
        fine_states = fine["states"][case["id"]]
        for name, (result, current), (_, previous), removed in zip(
                ("upper-support", "middle-excavated"), fine_states, coarse_states, ([UPPER], [UPPER, MIDDLE])):
            active, _, stress, _ = result
            sigma_z = [round(float(stress[i, 1]), 4) if active[i] else None for i in np.flatnonzero(show)]
            stages.append({"id": name, "removed": removed, "sigmaZMPa": sigma_z, **current})
            refinement.append({
                "scheme": case["id"], "stage": name,
                "crownSettlementAbsoluteDiffMm": abs(current["crownSettlementMm"]-previous["crownSettlementMm"]),
                "rightSpringlineSigmaZAbsoluteDiffMPa": abs(current["rightSpringlineRockSigmaZMPa"]-previous["rightSpringlineRockSigmaZMPa"]),
            })
        schemes.append({**case, "stages": stages})
    if any(r["crownSettlementAbsoluteDiffMm"] > .15 or r["rightSpringlineSigmaZAbsoluteDiffMPa"] > .25 for r in refinement):
        raise ValueError(f"Mesh sensitivity exceeds the illustrative comparison tolerance: {refinement}")
    artifact = {
        "schema": 2, "kind": "illustrative-plane-strain", "mileage": STATION, "scenario": "yk2250-arch-thickness-comparison",
        "coordinates": "source cross-section lateral x and up z, metres",
        "input": {
            "rockEMPa": ROCK_E_MPA, "rockNu": ROCK_NU, "initialMPa": INITIAL_MPA.tolist(),
            "farBoundaryM": FRAME_RADIUS, "boundary": "zero incremental displacement on far edges",
            "archEMPa": LINING_E_MPA, "archNu": LINING_NU,
            "arch": "stress-free upper arc axial membrane, bonded, unit longitudinal width",
        },
        "sourceFiles": {str(p.relative_to(ROOT)).replace("\\", "/"): hashlib.sha256(p.read_bytes()).hexdigest()
                        for p in (NORMAL_SECTIONS, CAVITY, BENCH, IVB_THICKNESS, VA_THICKNESS)},
        "bounds": list(ROCK_DOMAIN), "stressRangeMPa": [-5, 1],
        "elements": compressed[elements[show]].tolist(), "regions": material[show].tolist(),
        "points": np.round(points[vertices], 5).tolist(), "outline": fine["outline"].round(5).tolist(),
        "benchElevations": fine["cuts"], "crown": fine["crown"].round(5).tolist(),
        "springline": {"center": fine["patch"].round(5).tolist(), "radiusM": 1},
        "meshChecks": {"coarseAreaM2": .38, "fineAreaM2": .16, "coarseTriangles": len(coarse["elems"]),
                       "fineTriangles": len(elements), "sensitivity": refinement},
        "schemes": schemes,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(artifact, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    for scheme in schemes:
        for stage in scheme["stages"]:
            print(scheme["id"], stage["id"], stage["crownSettlementMm"], stage["rightSpringlineRockSigmaZMPa"], stage["relativeResidual"])
    print(artifact["meshChecks"])


if __name__ == "__main__":
    main()

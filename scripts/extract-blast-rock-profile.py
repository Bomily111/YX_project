"""Measure the blast review rock cavity against the original tunnel005 lining."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct

import numpy as np


def read_mesh(path):
    with path.open('rb') as stream:
        stream.read(12)
        length, _ = struct.unpack('<II', stream.read(8))
        document = json.loads(stream.read(length))
        length, _ = struct.unpack('<II', stream.read(8))
        data = stream.read(length)
    primitive = document['meshes'][0]['primitives'][0]

    def accessor(index, dtype, width):
        value = document['accessors'][index]
        view = document['bufferViews'][value['bufferView']]
        offset = value.get('byteOffset', 0) + view.get('byteOffset', 0)
        return np.frombuffer(data, dtype=dtype, count=value['count'] * width, offset=offset).reshape(-1, width)

    return accessor(primitive['attributes']['POSITION'], '<f4', 3), accessor(primitive['indices'], '<u4', 1).reshape(-1, 3)


def section_segments(positions, triangles, station):
    origin = np.array(station['origin'])
    lateral, up, forward = (np.array(station[name]) for name in ('lateral', 'up', 'forward'))
    points = positions[triangles] - origin
    distances = points @ forward
    intersections = np.full((len(points), 3, 2), np.nan)
    for edge in range(3):
        following = (edge + 1) % 3
        a, b = distances[:, edge], distances[:, following]
        crossed = (a < 0) != (b < 0)
        a, b = a[crossed], b[crossed]
        hit = points[crossed, edge] + (points[crossed, following] - points[crossed, edge]) * (a / (a - b))[:, None]
        intersections[crossed, edge, 0] = hit @ lateral
        intersections[crossed, edge, 1] = hit @ up
    valid = np.count_nonzero(np.isfinite(intersections[:, :, 0]), axis=1) == 2
    segments = intersections[valid]
    return segments[np.isfinite(segments[:, :, 0])].reshape(-1, 2, 2)


def outer_radius(segments, direction):
    start = segments[:, 0]
    delta = segments[:, 1] - start
    cross = direction[0] * delta[:, 1] - direction[1] * delta[:, 0]
    valid = np.abs(cross) > 1e-9
    start, delta, cross = start[valid], delta[valid], cross[valid]
    radius = (start[:, 0] * delta[:, 1] - start[:, 1] * delta[:, 0]) / cross
    edge_fraction = (start[:, 0] * direction[1] - start[:, 1] * direction[0]) / cross
    hits = np.sort(radius[(radius > 0) & (edge_fraction >= -1e-7) & (edge_fraction <= 1 + 1e-7)])
    if not len(hits):
        raise ValueError('No tunnel lining at this angle')
    # Exclude duplicate triangle-edge hits when determining the lining thickness.
    inner = hits[hits < hits[-1] - .04]
    if not len(inner):
        raise ValueError('No separate inner lining boundary at this angle')
    return float(hits[-1]), float(hits[-1] - inner[-1])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('frames', type=Path, help='Source model and station frames captured in Cesium')
    parser.add_argument('--output', type=Path, default=Path('src/modules/rock/blast-tunnel-outer-profile.json'))
    args = parser.parse_args()
    source = Path('public/data/tunnel/tunnel005.glb')
    positions, indices = read_mesh(source)
    data = json.loads(args.frames.read_text(encoding='utf-8'))
    # The blast task and all its cutaway windows lie within this interior part of tunnel005.
    stations = [station for station in data['stations'][::2] if 3660 <= station['at'] <= 4100]
    # Match the rock mesh angular sampling (15 m half-width, 35 m reference height, 7 m below).
    breaks = [-math.pi / 2, -math.atan2(7, 15), math.atan2(35, 15), math.pi / 2]
    angles = []
    for first, last in zip(breaks, breaks[1:]):
        steps = math.ceil((last - first) / math.radians(2))
        angles.extend(first + (last - first) * step / steps for step in range(steps))
    angles.append(math.pi / 2)

    axis = np.array(stations[len(stations) // 2]['forward'])
    projected = positions @ axis
    tri_projected = projected[indices]
    low, high = tri_projected.min(axis=1), tri_projected.max(axis=1)
    profiles = []
    crowns = []
    min_thickness = float('inf')
    # Keep the contact inside the lining thickness, including at the cut edge and
    # between sampled sections after mesh simplification.
    inset = .14
    for station in stations:
        # All captured headings are nearly parallel. The margin only restricts candidate triangles;
        # each actual intersection uses the exact captured section plane.
        center = np.array(station['origin']) @ axis
        candidates = indices[(low <= center + 5) & (high >= center - 5)]
        segments = section_segments(positions, candidates, station)
        radii = []
        crown = []
        for side in (-1, 1):
            values = []
            for angle in angles:
                direction = np.array([side * math.cos(angle), math.sin(angle)])
                try:
                    radius, thickness = outer_radius(segments, direction)
                except ValueError as error:
                    raise ValueError(f"Station {station['at']}, side {side}, angle {math.degrees(angle):.2f}: {error}") from error
                min_thickness = min(min_thickness, thickness)
                values.append(round(radius - min(inset, thickness / 2), 4))
                if angle == angles[-1]:
                    crown.append(round(radius - thickness, 4))
            radii.append(values)
        profiles.append(radii)
        crowns.append(crown)
    report = {'source': source.as_posix(), 'sourceSha256': hashlib.sha256(source.read_bytes()).hexdigest(),
              'stationOriginHeightM': 1.5, 'lateralOffsetM': .55, 'contactInsetM': inset,
              'start': stations[0]['at'], 'step': stations[1]['at'] - stations[0]['at'],
              'angles': len(angles), 'radii': profiles, 'crownInnerRadii': crowns}
    args.output.write_text(json.dumps(report, separators=(',', ':')) + '\n', encoding='utf-8')
    print(f'{len(profiles)} sections, {len(angles)} rays per half, minimum separated lining thickness: {min_thickness:.3f} m')


if __name__ == '__main__':
    main()

"""Build the single three-bench demonstration asset with Blender 4.5."""
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.noise import noise_vector, seed_set

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/data/tunnel"
NAME = "\u4e09\u53f0\u9636"
PROFILE = json.loads((ROOT / "src/modules/face-sketch/tunnel-normal-sections.json").read_text())
ORIGIN = PROFILE["sourceGltfOrigin"]
SECTIONS = PROFILE["sections"]
CAVITY = json.loads((ROOT / "src/modules/rock/three-bench-cavity.json").read_text())
SOURCE_OUTLINE = SECTIONS[0]["outline"]
SOURCE_WIDTH = max(abs(x) for x, _ in SOURCE_OUTLINE)
SOURCE_CROWN = max(h for _, h in SOURCE_OUTLINE)
SOURCE_FLOOR = min(h for _, h in SOURCE_OUTLINE)
INSET = CAVITY["benchInsetM"]
OUTLINE = [
    [x*(CAVITY["halfWidthM"]-INSET)/SOURCE_WIDTH,
     h*((CAVITY["floorM"]+INSET)/SOURCE_FLOOR if h < 0 else (CAVITY["crownM"]-INSET)/SOURCE_CROWN)]
    for x, h in SOURCE_OUTLINE
]
FRONTS = (0, 6, 12)
END = 22
FLOORS = (CAVITY["floorM"]+INSET, 0, 2.8, CAVITY["crownM"]-INSET)
FACE_RELIEF = 0.22
DECK_RELIEF = 0.085
LIP_RELIEF = 0.14
LIP_DROP = 0.06
WIDTH_CELLS = 70
HEIGHT_CELLS = 24
STATION_SPLITS = 4

bpy.ops.wm.read_factory_settings(use_empty=True)
seed_set(2244)
material = bpy.data.materials.new("Natural rock and excavation dust")
material.use_nodes = True
material.node_tree.nodes.clear()
shader = material.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
output = material.node_tree.nodes.new("ShaderNodeOutputMaterial")
material.node_tree.links.new(shader.outputs["BSDF"], output.inputs["Surface"])
shader.inputs["Roughness"].default_value = 1
shader.inputs["Emission Color"].default_value = (.016,.016,.015,1)
shader.inputs["Emission Strength"].default_value = 1
colors = material.node_tree.nodes.new("ShaderNodeVertexColor")
colors.layer_name = "RockColor"
material.node_tree.links.new(colors.outputs["Color"], shader.inputs["Base Color"])


def lerp(a, b, t):
    return a + (b - a) * t


def clamp(x):
    return min(1, max(0, x))


def smoothstep(x):
    t = clamp(x)
    return t * t * (3 - 2 * t)


def width_at(outline, h):
    hits = [lerp(a[0], b[0], (h - a[1]) / (b[1] - a[1]))
            for a, b in zip(outline, outline[1:] + outline[:1]) if (a[1] < h) != (b[1] < h)]
    if len(hits) < 2:
        raise RuntimeError("Incomplete tunnel section")
    return min(hits), max(hits)


def section_rows(section, low, high):
    outline = OUTLINE
    # Common cut levels meet exactly. Only the original outline's extrema are inset.
    bottom = max(low, min(p[1] for p in outline) + 0.00005)
    crown = min(high, max(p[1] for p in outline) - 0.00005)
    frame = section["frame"]
    result = []
    for j in range(HEIGHT_CELLS + 1):
        h = lerp(bottom, crown, j / HEIGHT_CELLS)
        left, right = width_at(outline, h)
        line = []
        for x in (left, right):
            p = [frame["center"][i] + frame["lateral"][i]*x + frame["up"][i]*h for i in range(3)]
            line.append(Vector((p[2] - ORIGIN[2], p[0] - ORIGIN[0], p[1] - ORIGIN[1])))
        result.append(line)
    return result


def fields(point):
    x, y, z = point
    broad = noise_vector((x*.53 + 11, y*.61, z*.92), noise_basis="PERLIN_NEW")
    grain = noise_vector((x*3.2 + 7, y*3.7, z*3.1), noise_basis="PERLIN_NEW")
    bedding = math.sin((z + .20*x + .14*y + .40*broad.y)*8)
    cross_joint = math.sin((x - .55*z + .30*y + .24*broad.z)*4.6)
    seam = max(((bedding+1)/2)**20, .7*((cross_joint+1)/2)**24)
    return broad, grain, seam


vertices, corner_colors, faces, smoothing = [], [], [], []
vertex_by_position = {}
# Three distinct value ranges remain legible under the platform's directional light.
band_palettes = (
    ((.018,.017,.016), (.045,.043,.039)),
    ((.15,.14,.12), (.30,.275,.23)),
    ((.52,.53,.52), (.82,.83,.80)),
)


def add_band(band, front):
    rows = [section_rows(section, FLOORS[band], FLOORS[band+1]) for section in SECTIONS[front:END+1]]
    indices = {}
    colors_by_vertex = {}
    length = (END-front)*STATION_SPLITS
    next_front = FRONTS[band+1] if band+1 < len(FRONTS) else front

    def vertex(along, row, across):
        key = (along,row,across)
        if key in indices:
            return indices[key]
        station = along / STATION_SPLITS
        a, b = int(station), min(int(station)+1,len(rows)-1)
        alpha = station-a
        u = across/WIDTH_CELLS
        left = rows[a][row][0].lerp(rows[b][row][0], alpha)
        right = rows[a][row][1].lerp(rows[b][row][1], alpha)
        position = left.lerp(right,u)
        broad, grain, seam = fields(position)
        patches = smoothstep(.5 + .83*broad.x + .23*grain.y)
        tone = clamp(.45 + .36*patches + .26*grain.x - .14*seam)
        edge = smoothstep(min(u,1-u)*9)
        vertical = row/HEIGHT_CELLS
        face = along == 0
        deck = row == HEIGHT_CELLS and next_front > front
        exposed = deck and station < next_front-front
        if face:
            interior = FACE_RELIEF * smoothstep(min(vertical,1-vertical)*7)
            interior *= clamp(.46 + .49*broad.z + .34*grain.z - .19*seam)
            lip = LIP_RELIEF * clamp(.48 + .58*broad.y + .30*grain.z)
            # Recess the crest and face inside the unchanged sidewall outline.
            position.y += edge * lerp(interior,lip,smoothstep((vertical-.76)/.24))
        if band < len(FRONTS)-1 and (face or exposed):
            crest = smoothstep((vertical-.77)/.23) * smoothstep(1-station/.7)
            position.z -= LIP_DROP * edge * crest * clamp(.42 + .59*broad.y + .32*grain.y)
        if exposed:
            fade = edge * smoothstep(station*2) * smoothstep((next_front-front-station)*2)
            position.z -= DECK_RELIEF * fade * clamp(.42 + .44*broad.z + .40*grain.z)
        shadow = .89 + .11*smoothstep(vertical*3) if face else .95
        dark, light = band_palettes[band]
        shared_key = tuple(position)
        if shared_key not in vertex_by_position:
            vertex_by_position[shared_key] = len(vertices)
            vertices.append(position)
        indices[key] = vertex_by_position[shared_key]
        colors_by_vertex[indices[key]] = tuple(shadow*lerp(lo,hi,tone)
                                               for lo,hi in zip(dark,light))+(1,)
        return indices[key]

    def cell(a,b,c,d,flip=False,split=False,smooth=False):
        ids = [vertex(*coord) for coord in (a,b,c,d)]
        if flip:
            ids.reverse()
        if split:
            faces.extend((ids[:3], [ids[0],ids[2],ids[3]]))
            corner_colors.extend(colors_by_vertex[i] for i in (ids[0],ids[1],ids[2],ids[0],ids[2],ids[3]))
            smoothing.extend((smooth,smooth))
        else:
            faces.append(ids)
            corner_colors.extend(colors_by_vertex[i] for i in ids)
            smoothing.append(smooth)

    for z in (0,length):
        for y in range(HEIGHT_CELLS):
            for x in range(WIDTH_CELLS):
                cell((z,y,x),(z,y,x+1),(z,y+1,x+1),(z,y+1,x),flip=z==length,split=z==0)
    for z in range(length):
        for y in range(HEIGHT_CELLS):
            for x in (0,WIDTH_CELLS):
                cell((z,y,x),(z,y+1,x),(z+1,y+1,x),(z+1,y,x),flip=x==WIDTH_CELLS,smooth=True)
        for x in range(WIDTH_CELLS):
            if band == 0:
                cell((z,0,x),(z+1,0,x),(z+1,0,x+1),(z,0,x+1))
            if band == len(FRONTS)-1 or z/STATION_SPLITS < next_front-front:
                y = HEIGHT_CELLS
                cell((z,y,x),(z+1,y,x),(z+1,y,x+1),(z,y,x+1),flip=True,
                     split=band<len(FRONTS)-1,smooth=band==len(FRONTS)-1)


def create_rock():
    for band, front in enumerate(FRONTS):
        add_band(band,front)
    name = "Three-bench remaining rock"
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(material)
    layer = mesh.color_attributes.new(name="RockColor", type="FLOAT_COLOR", domain="CORNER")
    for item, color in zip(layer.data, corner_colors):
        item.color = color
    # Smooth the curved flank while keeping the excavated surfaces faceted.
    for polygon, smooth in zip(mesh.polygons, smoothing):
        polygon.use_smooth = smooth
    obj["front_offsets_m"] = FRONTS
    obj["demonstration_only"] = True
    return obj


rock = create_rock()
rock.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(OUT / (NAME + ".glb")), export_format="GLB", use_selection=True,
                         export_extras=True, export_vertex_color="ACTIVE")

metadata = {
    "demonstration": True,
    "profileSource": PROFILE["source"],
    "profileMethod": PROFILE["method"],
    "sourceGltfOrigin": ORIGIN,
    "advanceAxis": "source-centerline arc-length; asset coordinates retain source basis",
    "units": "m",
    "upperFront": FRONTS[2], "middleFront": FRONTS[1], "lowerFront": FRONTS[0], "end": END,
    "elevations": FLOORS,
    "cavityProfile": CAVITY,
    "stationCount": len(SECTIONS),
    "stationSpacingM": 1,
    "meshStationSpacingM": 1/STATION_SPLITS,
    "centerlineFitResidualM": PROFILE["centerlineFitResidualM"],
    "faceReliefLimitM": FACE_RELIEF, "deckReliefLimitM": DECK_RELIEF,
    "constructionReference": "https://www.crecg.com/web/xwzx61/zfgsdt39/2025021110093427333/index.html",
    "note": "Bench geometry follows the source tunnel section. Front offsets, surface relief and colors are illustrative.",
}
for path in [OUT / (NAME + ".metadata.json"), ROOT / "src/modules/rock/three-bench.metadata.json"]:
    path.write_text(json.dumps(metadata, ensure_ascii=False, indent=2)+"\n", encoding="utf8")


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


scene = bpy.context.scene
scene.world = bpy.data.worlds.new("Studio")
scene.world.use_nodes = True
scene.world.node_tree.nodes.clear()
background = scene.world.node_tree.nodes.new("ShaderNodeBackground")
world_output = scene.world.node_tree.nodes.new("ShaderNodeOutputWorld")
scene.world.node_tree.links.new(background.outputs[0], world_output.inputs[0])
background.inputs[0].default_value = (.08,.105,.13,1)
background.inputs[1].default_value = .45
bpy.ops.object.camera_add(location=(21,-18,15))
camera = bpy.context.object
aim(camera,(0,10,1))
camera.data.type = "ORTHO"
camera.data.ortho_scale = 31
scene.camera = camera
for location, energy, size in [((3,-11,17),4300,9),((-15,5,12),2400,11),((8,25,17),2600,12)]:
    bpy.ops.object.light_add(type="AREA",location=location)
    light = bpy.context.object
    light.data.energy = energy
    light.data.shape = "DISK"
    light.data.size = size
    aim(light,(0,8,0))
scene.render.engine = "CYCLES"
scene.cycles.samples = 16
scene.cycles.use_denoising = True
scene.render.resolution_x = 1400
scene.render.resolution_y = 900
scene.render.filepath = str(OUT / (NAME + ".png"))
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / (NAME + ".blend")))
if "--skip-render" not in sys.argv:
    bpy.ops.render.render(write_still=True)

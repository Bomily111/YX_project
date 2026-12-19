import * as C from 'cesium'
import profile from '@/modules/face-sketch/tunnel-normal-sections.json'
import { chainageService } from '@/platform/coordinates/ChainageService'
import { taskCameraSelection } from './TaskCameraView'
import { hasTaskTunnelSection } from './TaskTunnelSection'
import { excavationCavityOutline, excavationSectionPoint } from './ExcavationSectionFrame'
import blastLining from '@/modules/rock/blast-tunnel-outer-profile.json'

const excavationRockExtent = { halfWidth: 34, above: 50, below: 9 }
const blastCavitySampling = { halfWidth: 15, above: 35, below: 7 }
export const blastRockExtent = { ...blastCavitySampling, above: 85 }
const continuationM = 48
const sectionCenterHeight = 1.5
type Section = typeof profile.sections[number]
const suspended = new WeakSet<C.Viewer>()

export function suspendExcavationRockCutaway(viewer: C.Viewer) {
  suspended.add(viewer)
  return () => suspended.delete(viewer)
}

// Split at the exact corners of the block so the exterior has flat faces.
const rockAngleBreaks = ({ halfWidth, above, below }: typeof excavationRockExtent) =>
  [-Math.PI / 2, -Math.atan2(below, halfWidth), Math.atan2(above, halfWidth), Math.PI / 2]

function rockAngles(extent: typeof excavationRockExtent, sampling = extent) {
  const angleBreaks = rockAngleBreaks(extent)
  const samplingBreaks = rockAngleBreaks(sampling)
  return angleBreaks.slice(0, -1).flatMap((start, i) => {
    const span = angleBreaks[i + 1] - start
    const steps = Math.ceil((samplingBreaks[i + 1] - samplingBreaks[i]) / C.Math.toRadians(2))
    return Array.from({ length: steps }, (_, j) => start + span * j / steps)
  }).concat(Math.PI / 2)
}

function outlineDistance(outline: Section['outline'], x: number, y: number, height: number) {
  let distance = Infinity
  for (let i=0;i<outline.length;i++) {
    const a = outline[i], b = outline[(i+1)%outline.length]
    const dx = b[0]-a[0], dy = b[1]-a[1]
    const cross = x*dy-y*dx
    if (Math.abs(cross)<1e-10) continue
    const along = (a[0]*dy-(a[1]-height)*dx)/cross
    const edge = (a[0]*y-(a[1]-height)*x)/cross
    if (along>0 && edge>=0 && edge<=1) distance = Math.min(distance,along)
  }
  if (!Number.isFinite(distance)) throw Error('示意围岩剖切超出源断面轮廓')
  return distance
}

function sectionRings(pointAt: (x: number, y: number) => C.Cartesian3,
  extent: typeof excavationRockExtent, cavityAngles: number[], outsideAngles: number[], side: number,
  radiusAt: (index: number, x: number, y: number) => number, crownInnerRadius?: number) {
  const inside:C.Cartesian3[] = [], outside:C.Cartesian3[] = []
  for (const [index, angle] of cavityAngles.entries()) {
    const x = Math.abs(angle)===Math.PI/2 ? 0 : side*Math.cos(angle)
    const y = Math.sin(angle)
    const radius = radiusAt(index,x,y)
    inside.push(pointAt(x*radius,sectionCenterHeight+y*radius))
    const outsideAngle = outsideAngles[index]
    const ox = Math.abs(outsideAngle) === Math.PI/2 ? 0 : side * Math.cos(outsideAngle)
    const oy = Math.sin(outsideAngle)
    const verticalExtent = oy < 0 ? extent.below : extent.above
    const block = Math.min(extent.halfWidth / Math.abs(ox), verticalExtent / Math.abs(oy))
    outside.push(pointAt(ox * block, sectionCenterHeight + oy * block))
  }
  return {inside,outside, crownInner: crownInnerRadius === undefined ? undefined : pointAt(0, sectionCenterHeight + crownInnerRadius)}
}

function extendSection(section: Section, distanceM: number):Section {
  const {center,forward} = section.frame
  return {...section,distanceM:section.distanceM+distanceM,
    frame:{...section.frame,center:center.map((value,i)=>value+forward[i]*distanceM)}}
}

function rockGeometry(rings: ReturnType<typeof sectionRings>[], side: number, textureHeightScale: number) {
  const inside = rings.map(ring=>ring.inside), outside = rings.map(ring=>ring.outside)
  const lastColumn = inside[0].length-1
  const coordinates:number[] = [], texture:number[] = [], indices:number[] = []
  const strip = (rows:C.Cartesian3[][], zone:number, reverse=false, endFace=false) => {
    const first = coordinates.length/3
    const columns = rows[0].length
    for (let r=0;r<rows.length;r++) for (let c=0;c<columns;c++) {
      const {x,y,z} = rows[r][c]
      coordinates.push(x,y,z)
      let v = c/(columns-1)*.85
      if (zone===1) v=(y+9+Math.abs(x)*.15)/(72*textureHeightScale)
      if (zone===2) v=(y+8)/(66*textureHeightScale)
      texture.push(endFace ? x/8 : -z/8,zone+.04+v)
    }
    for (let r=0;r<rows.length-1;r++) for (let c=0;c<columns-1;c++) {
      const a=first+r*columns+c, b=a+1, d=a+columns, e=d+1
      if (reverse !== (side<0)) indices.push(a,e,b,a,d,e)
      else indices.push(a,b,e,a,e,d)
    }
  }
  strip(inside,0)
  strip(outside,1,true)
  // Both cut faces share the transverse center plane of each source profile.
  strip(inside.map((row,i)=>[row[0],outside[i][0]]),2,true)
  strip(inside.map((row,i)=>[row[lastColumn],outside[i][lastColumn]]),2)
  // The GLB clipping operation opens surface triangles without closing the lining thickness.
  // Fill the exposed crown section up to the measured inner lining, in concrete rather than rock.
  if (rings[0].crownInner) strip(rings.map((ring,i)=>[ring.crownInner!, inside[i][lastColumn]]),3)
  for (const row of [0,rings.length-1]) strip([inside[row],outside[row]],2,row!==0,true)
  const positions = Float64Array.from(coordinates)
  const attributes = new C.GeometryAttributes()
  attributes.position = new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.DOUBLE,componentsPerAttribute:3,values:positions})
  attributes.st = new C.GeometryAttribute({componentDatatype:C.ComponentDatatype.FLOAT,componentsPerAttribute:2,values:Float32Array.from(texture)})
  return C.GeometryPipeline.computeNormal(new C.Geometry({
    attributes, indices:Uint16Array.from(indices), primitiveType:C.PrimitiveType.TRIANGLES,
    boundingSphere:C.BoundingSphere.fromVertices(positions),
  }))
}

function rockAppearance() {
  return new C.MaterialAppearance({
    materialSupport:C.MaterialAppearance.MaterialSupport.TEXTURED,
    faceForward:true,
    translucent:false,
    material:new C.Material({
      translucent:false,
      fabric:{
        type:'ExcavationCutawayRock',
        source:`
          float stoneHash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
          }
          float stoneNoise(vec2 p) {
            vec2 i=floor(p), f=fract(p);
            f=f*f*(3.0-2.0*f);
            return mix(mix(stoneHash(i), stoneHash(i+vec2(1,0)), f.x),
                       mix(stoneHash(i+vec2(0,1)), stoneHash(i+vec2(1,1)), f.x), f.y);
          }
          float rockGrain(vec2 p) {
            mat2 rotate=mat2(.8,-.6,.6,.8);
            float value=0.0, amplitude=.54;
            for(int octave=0;octave<4;octave++) {
              value+=amplitude*stoneNoise(p);
              p=rotate*p*2.13+vec2(13.7,21.3);
              amplitude*=.48;
            }
            return value;
          }
          czm_material czm_getMaterial(czm_materialInput surface) {
            czm_material m=czm_getDefaultMaterial(surface);
            float zone=floor(surface.st.t);
            float across=fract(surface.st.t);
            vec2 p=vec2(surface.st.s,across*8.0);
            vec2 warp=vec2(rockGrain(p*3.1),rockGrain(p*3.7+41.0));
            vec2 broken=p+(warp-.5)*.16;
            float coarse=rockGrain(broken*16.0);
            float grit=rockGrain(broken*106.0);
            float cloud=rockGrain(p*3.4);
            float fracture=abs(rockGrain(broken*vec2(12.0,28.0))-.46);
            float fissure=(1.0-smoothstep(.002,.012,fracture))
                          *smoothstep(.51,.66,rockGrain(p*8.0+15.0));
            float verticalGrain=rockGrain(broken*vec2(38.0,12.0));
            float flakes=smoothstep(.40,.64,rockGrain(broken*vec2(19.0,16.0)));
            float paleMineral=smoothstep(.57,.70,coarse);
            float tone=.80+.28*(verticalGrain-.5)+.17*(grit-.5)+.13*(flakes-.5)
                       +.12*(cloud-.5)+.055*paleMineral-.045*fissure;
            vec3 exterior=vec3(.39,.385,.38)*tone;
            if(zone>=3.0) {
              vec3 concrete = vec3(.57,.56,.51) * (.87 + .19 * grit + .12 * coarse);
              m.diffuse = concrete;
              m.emission = concrete * .18;
            } else if(zone<1.0) {
              // Across the curved opening, retain a floor cue and a shadowed crown.
              float arc=clamp(across/.85,0.0,1.0);
              float floorLight=1.0-smoothstep(.12,.35,arc);
              float crownShade=smoothstep(.66,.98,arc);
              float excavation=rockGrain(broken*vec2(66.0,19.0));
              float innerTone=.67+.25*(coarse-.5)+.34*(excavation-.5)+.19*(grit-.5);
              innerTone*=1.0-.30*crownShade;
              vec3 innerColor=mix(vec3(.19,.213,.225),vec3(.26,.267,.269),floorLight);
              m.diffuse=innerColor*innerTone;
              m.emission=innerColor*.055;
            } else {
              m.diffuse=exterior*(zone<2.0?.94:1.0);
              m.emission=exterior*.08;
            }
            m.specular=.02;
            m.shininess=1.0;
            return m;
          }
        `,
      },
    }),
  })
}

/** Locally cut away the camera-facing rock half without modifying the source models. */
export function installExcavationRockCutaway(viewer:C.Viewer, excavation:C.Model, startOffset:number, chainage:number) {
  const sections = [...profile.supportSections.filter(section=>section.distanceM>=startOffset),...profile.sections]
  const first=sections[0], last=sections.at(-1)!
  // Continue the terminal profiles as a demonstration margin beside the assembled objects.
  if(chainageService.contains(chainage+first.distanceM-continuationM)) sections.unshift(extendSection(first,-continuationM))
  if(chainageService.contains(chainage+last.distanceM+continuationM)) sections.push(extendSection(last,continuationM))
  return mountRockCutaway(viewer, excavation.modelMatrix, sections.map(section => (x, y) => excavationSectionPoint(section, x, y)),
    excavationCavityOutline, excavationRockExtent, (eye) => {
      const selection = taskCameraSelection.value
      const visible = !suspended.has(viewer) && excavation.show && C.Cartesian3.magnitudeSquared(eye)<150**2 &&
        selection!=='geographic' && selection!=='support' && !hasTaskTunnelSection(viewer)
      return { visible, both: selection==='excavation-interior' }
    }).dispose
}

/** A local design reference in the same unit frame as the radial plot, never a scanned rock surface. */
export function installScanRockCutaway(viewer: C.Viewer, frame: C.Matrix4, contour: number[][], floor: number) {
  const outline = contour.map(p => [-p[0]!, p[2]! + floor])
  const stations = [-10, -4, 0, 4, 12].map(z => (x: number, y: number) => new C.Cartesian3(x, y, z))
  return mountRockCutaway(viewer, frame, stations, outline, { halfWidth: 24, above: 28, below: 12 },
    eye => ({ visible: C.Cartesian3.magnitudeSquared(eye) < 130 ** 2, both: Math.abs(eye.x) < 3 })).dispose
}

export function installBlastRockCutaway(viewer: C.Viewer, range: { start: number; end: number }, frame: C.Matrix4, lateralOffset: number) {
  // The cavity contacts the measured outer lining of tunnel005, with a small inset
  // within the lining thickness. Its interior and the illustrative rock extent stay independent.
  if (lateralOffset !== blastLining.lateralOffsetM || sectionCenterHeight !== blastLining.stationOriginHeightM ||
      blastLining.angles !== rockAngles(blastCavitySampling).length || range.start < blastLining.start ||
      range.end > blastLining.start + blastLining.step * (blastLining.radii.length - 1)) {
    throw Error('围岩侧剖超出已提取的隧道外壁轮廓')
  }
  const inverse = C.Matrix4.inverseTransformation(frame, new C.Matrix4())
  const intervals = Math.ceil((range.end - range.start) / 8)
  const chainages = Array.from({ length: intervals + 1 }, (_, i) => C.Math.lerp(range.start, range.end, i / intervals))
  const stations = chainages.map(at => {
    const station = chainageService.positionWithHeadingAt(at)!
    const enu = C.Transforms.eastNorthUpToFixedFrame(chainageService.worldPositionAt(at)!)
    const local = C.Matrix4.multiply(inverse, enu, new C.Matrix4())
    return (x: number, y: number) => C.Matrix4.multiplyByPoint(local,
      new C.Cartesian3((x + lateralOffset) * Math.cos(station.heading), -(x + lateralOffset) * Math.sin(station.heading), y),
      new C.Cartesian3())
  })
  const interpolateProfile = (stationIndex: number, read: (sample: number) => number) => {
    const sample = (chainages[stationIndex] - blastLining.start) / blastLining.step
    const lower = Math.min(Math.floor(sample), blastLining.radii.length - 2)
    return C.Math.lerp(read(lower), read(lower + 1), sample - lower)
  }
  const radiusAt = (stationIndex: number, side: number, angleIndex: number) =>
    interpolateProfile(stationIndex, sample => blastLining.radii[sample][side < 0 ? 0 : 1][angleIndex])
  const crownInnerAt = (stationIndex: number, side: number) =>
    interpolateProfile(stationIndex, sample => blastLining.crownInnerRadii[sample][side < 0 ? 0 : 1])
  let visible = true
  const rock = mountRockCutaway(viewer, frame, stations, radiusAt, blastRockExtent, () => ({ visible, both: false }), blastCavitySampling, crownInnerAt)
  return { dispose: rock.dispose, setVisible(value: boolean) {
    visible = value
    if (!viewer.isDestroyed()) { rock.update(); viewer.scene.requestRender() }
  } }
}

function mountRockCutaway(viewer: C.Viewer, modelMatrix: C.Matrix4, points: ((x: number, y: number) => C.Cartesian3)[],
  cavity: Section['outline'] | ((stationIndex: number, side: number, angleIndex: number) => number),
  extent: typeof excavationRockExtent, presentation: (eye: C.Cartesian3) => { visible: boolean; both: boolean },
  cavitySampling = extent, crownInnerAt?: (stationIndex:number, side:number) => number) {
  const cavityAngles = rockAngles(cavitySampling)
  const outsideAngles = rockAngles(extent, cavitySampling)
  const textureHeightScale = Math.max(1, extent.above / excavationRockExtent.above)
  const primitives = viewer.scene.primitives.add(new C.PrimitiveCollection())
  const worldToLocal = C.Matrix4.inverseTransformation(modelMatrix,new C.Matrix4())
  const eye = new C.Cartesian3()
  try {
    for (const side of [-1,1]) primitives.add(new C.Primitive({
      geometryInstances:new C.GeometryInstance({ geometry: rockGeometry(points.map((point, stationIndex) =>
        sectionRings(point, extent, cavityAngles, outsideAngles, side, (angleIndex, x, y) =>
          typeof cavity === 'function' ? cavity(stationIndex, side, angleIndex) : outlineDistance(cavity,x,y,sectionCenterHeight),
          crownInnerAt?.(stationIndex, side))), side, textureHeightScale) }),
      modelMatrix,
      // Material zones are encoded above 1 in st and require full texture coordinates.
      appearance:rockAppearance(), compressVertices:false, allowPicking:false, asynchronous:false, show:false,
    }))
    let farSide = 0
    const update = () => {
      C.Matrix4.multiplyByPoint(worldToLocal,viewer.camera.positionWC,eye)
      const nextSide = Math.abs(eye.x)<2 ? farSide : eye.x>0 ? 0 : 1
      farSide = nextSide
      const { visible, both } = presentation(eye)
      primitives.show = visible
      if (visible) for (let i=0;i<primitives.length;i++) primitives.get(i).show = both || i===farSide
    }
    update()
    const stop = viewer.scene.preUpdate.addEventListener(update)
    const dispose = () => {
      stop()
      if (!viewer.isDestroyed()) viewer.scene.primitives.remove(primitives)
    }
    return { update, dispose }
  } catch (error) {
    viewer.scene.primitives.remove(primitives)
    throw error
  }
}

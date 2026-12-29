import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { orbitPoint } from './projection'

/** neutronStar decorates the existing public-network body without changing its
 * size, hit target or topology: a compact hot surface and two magnetic polar
 * beams. The beams are purely symbolic, never a live-traffic indicator. */
export function neutronStar(
  material: THREE.MeshLambertMaterial,
  radius: number,
  time: { value: number },
) {
  material.color.set('#6ea7ed')
  material.emissive.set('#397bd8')
  material.onBeforeCompile = (shader) => {
    shader.uniforms.neutronTime = time
    shader.vertexShader = 'varying vec3 neutronLocal;\n' + shader.vertexShader
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n neutronLocal=normalize(position);',
    )
    shader.fragmentShader =
      'uniform float neutronTime;\n varying vec3 neutronLocal;\n' +
      shader.fragmentShader
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 p=normalize(neutronLocal);
      float turbulence=sin(p.z*11.0+p.x*13.0+neutronTime*1.7);
      float filament=.5+.5*sin(p.x*35.0+p.y*27.0+sin(p.z*23.0+neutronTime*.9)*2.0+turbulence*1.4);
      float crust=.5+.5*sin(p.z*48.0-p.x*26.0+cos(p.y*19.0-neutronTime*1.35)*2.0);
      float heat=smoothstep(.15,.88,filament*.58+crust*.42);
      float fracture=smoothstep(.78,.98,.5+.5*sin(p.x*91.0+p.y*75.0+p.z*59.0+turbulence));
      diffuseColor.rgb=mix(vec3(.035,.14,.52),vec3(.65,.84,1.0),heat);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.82,.94,1.0),fracture*.38);
      `,
    )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += mix(vec3(.055,.16,.53),vec3(.56,.76,.95),heat);
      `,
    )
  }
  material.customProgramCacheKey = () => 'landing-neutron-star-v2'
  // Flared cones start just inside each pole; the shader fades outward so
  // their tips neither produce opaque bars nor interfere with pointer hits.
  const beamLength = radius * 2.15
  const center = radius * 0.82 + beamLength / 2
  const north = new THREE.CylinderGeometry(
    radius * 0.34,
    radius * 0.09,
    beamLength,
    10,
    1,
    true,
  ).translate(0, center, 0)
  const south = new THREE.CylinderGeometry(
    radius * 0.09,
    radius * 0.34,
    beamLength,
    10,
    1,
    true,
  ).translate(0, -center, 0)
  const geometry = mergeGeometries([north, south])
  north.dispose()
  south.dispose()
  const beam = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { starRadius: { value: radius }, neutronTime: time },
      vertexShader: `
        varying float distanceFromCore;
        void main(){
          distanceFromCore=abs(position.y);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
        }`,
      fragmentShader: `
        uniform float starRadius;
        uniform float neutronTime;
        varying float distanceFromCore;
        void main(){
          float t=clamp((distanceFromCore/starRadius-.82)/2.15,0.0,1.0);
          float alpha=(.43+.09*sin(neutronTime*2.0+t*14.0))*(1.0-smoothstep(.02,1.0,t));
          gl_FragColor=vec4(mix(vec3(.48,.72,1.0),vec3(.08,.29,.81),t),alpha);
          #include <colorspace_fragment>
        }`,
    }),
  )
  beam.rotation.z = 0.88
  return beam
}

/** The public pulsar spins around its own axis, not its fixed public boundary. */
export const neutronSpin = (seconds: number) => seconds * 8.5

/** Fixed, deterministic fragment profiles. All ejection motion, decay and short
 * trails are evaluated in a single point draw. No per-frame buffer uploads,
 * allocation, new timers or implication that this is live attack traffic. */
export function neutronFragments(radius: number, time: { value: number }) {
  const count = 48
  const direction = new Float32Array(count * 3)
  const motion = new Float32Array(count * 4)
  const hash = (n: number) => {
    const v = Math.sin(n * 127.1 + 311.7) * 43758.5453
    return v - Math.floor(v)
  }
  for (let i = 0; i < count; i++) {
    const burst = Math.floor(i / 12)
    const seed = i + 19
    const azimuth = burst * 2.399963 + (hash(seed) - 0.5) * 1.75
    const y = (hash(seed + 73) - 0.5) * 1.35
    const horizontal = Math.sqrt(1 - y * y)
    direction.set(
      [horizontal * Math.cos(azimuth), y, horizontal * Math.sin(azimuth)],
      i * 3,
    )
    // Four intermittent, overlapping burst windows in a 5.6s cycle,
    // preserving small individual ejecta variation.
    motion.set(
      [
        burst * 1.4 + hash(seed + 113) * 0.18,
        0.68 + hash(seed + 29) * 0.35,
        1.7 + hash(seed + 53) * 1.6,
        hash(seed + 97),
      ],
      i * 4,
    )
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(count * 3), 3),
  )
  geometry.setAttribute(
    'ejectDirection',
    new THREE.BufferAttribute(direction, 3),
  )
  geometry.setAttribute('ejectMotion', new THREE.BufferAttribute(motion, 4))
  const pixelScale = { value: 480 }
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { neutronTime: time, starRadius: { value: radius }, pixelScale },
    vertexShader: `
      uniform float neutronTime;
      uniform float starRadius;
      uniform float pixelScale;
      attribute vec3 ejectDirection;
      attribute vec4 ejectMotion;
      varying float opacity;
      varying vec2 velocity;
      varying float seed;
      void main(){
        float age=mod(neutronTime+5.6-ejectMotion.x,5.6);
        float t=clamp(age/ejectMotion.y,0.0,1.0);
        opacity=smoothstep(0.0,.12,t)*(1.0-smoothstep(.3,1.0,t));
        vec3 center=ejectDirection*starRadius*(1.05+ejectMotion.z*t);
        vec4 view=modelViewMatrix*vec4(center,1.0);
        gl_Position=projectionMatrix*view;
        gl_PointSize=clamp(starRadius*pixelScale*.34/max(.03,-view.z),5.0,28.0);
        vec2 v=(modelViewMatrix*vec4(ejectDirection,0.0)).xy;
        velocity=length(v)>.0001?normalize(v):vec2(1.0,0.0);
        seed=ejectMotion.w;
      }`,
    fragmentShader: `
      varying float opacity;
      varying vec2 velocity;
      varying float seed;
      void main(){
        vec2 q=gl_PointCoord*2.0-1.0;
        q.y=-q.y;
        float along=dot(q,velocity);
        float crosswind=dot(q,vec2(-velocity.y,velocity.x));
        vec2 head=vec2(along-.32,crosswind);
        float irregular=abs(head.x)+abs(head.y+.12*sin(head.x*10.0+seed*12.0));
        float core=1.0-smoothstep(.19,.56,irregular);
        float tail=(1.0-smoothstep(.08,.29,abs(crosswind)))*smoothstep(-.95,.16,along)*(1.0-smoothstep(.14,.42,along));
        float alpha=opacity*max(core*.94,tail*.58);
        if(alpha<.018)discard;
        vec3 heat=mix(vec3(.18,.51,1.0),vec3(1.0,.66,.21),smoothstep(.76,.99,seed));
        gl_FragColor=vec4(mix(heat,vec3(.92,.98,1.0),core*.76),alpha);
        #include <colorspace_fragment>
      }`,
  })
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false
  return { points, pixelScale }
}

/** curvedRoute creates a smooth spatial path between conceptual relationship endpoints. */
export function curvedRoute(
  a: THREE.Vector3,
  b: THREE.Vector3,
): THREE.CubicBezierCurve3 {
  const delta = b.clone().sub(a)
  const normal = delta.clone().cross(new THREE.Vector3(0, 1, 0))
  if (normal.lengthSq() < 0.01)
    normal.copy(delta).cross(new THREE.Vector3(1, 0, 0))
  normal
    .normalize()
    .multiplyScalar(Math.min(1.35, Math.max(0.28, delta.length() * 0.22)))
  return new THREE.CubicBezierCurve3(
    a.clone(),
    a.clone().addScaledVector(delta, 0.28).add(normal),
    a.clone().addScaledVector(delta, 0.72).add(normal),
    b.clone(),
  )
}

/** spacecraft creates an original silver spacecraft with a bright axial blue exhaust. */
export function spacecraft(): THREE.Group {
  const group = new THREE.Group()
  const hull = new THREE.MeshStandardMaterial({
    color: 0xd7ded8,
    roughness: 0.48,
    metalness: 0.68,
  })
  // One opaque draw per spacecraft, preserving the original hull/fin geometry.
  const hullShapes: THREE.BufferGeometry[] = [
    new THREE.CylinderGeometry(0.055, 0.055, 0.23, 12),
    new THREE.ConeGeometry(0.055, 0.1, 12).translate(0, 0.165, 0),
  ]
  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI * 2) / 3
    hullShapes.push(
      new THREE.BoxGeometry(0.08, 0.08, 0.017)
        .rotateY(-angle)
        .translate(Math.cos(angle) * 0.055, -0.08, Math.sin(angle) * 0.055),
    )
  }
  const merged = mergeGeometries(hullShapes)
  group.add(new THREE.Mesh(merged, hull))
  hullShapes.forEach((shape) => shape.dispose())
  // One tapered exhaust draw, independent of route semantics. The local
  // +Y nose follows the path tangent; the flame extends along -Y.
  const length = 0.21
  const trail = new THREE.Mesh(
    new THREE.ConeGeometry(0.043, length, 9),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { flameLength: { value: length } },
      vertexShader: `
        uniform float flameLength;
        varying float axial;
        void main(){
          axial=clamp(position.y/flameLength+.5,0.0,1.0);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
        }`,
      fragmentShader: `
        varying float axial;
        void main(){
          // Linear-space white-blue nozzle, saturated cyan plume and blue tip.
          vec3 core=vec3(.72,.96,1.0);
          vec3 blue=mix(vec3(.015,.62,1.0),vec3(.008,.14,.92),axial);
          vec3 color=mix(core,blue,smoothstep(.0,.36,axial));
          float alpha=(1.0-smoothstep(.24,1.0,axial))*.98;
          gl_FragColor=vec4(color,alpha);
          #include <colorspace_fragment>
        }`,
    }),
  )
  trail.position.y = -0.115 - length / 2
  trail.rotation.x = Math.PI
  group.add(trail)
  group.scale.setScalar(1.15)
  return group
}

/** random derives a deterministic fractional value for repeatable decorative asteroid placement. */
function random(seed: number): number {
  const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return v - Math.floor(v)
}

/** makeAsteroidBelt creates a low-overhead 3D debris band to mark a conceptual trust radius. */
export function makeAsteroidBelt(
  radius: number,
  count: number,
  color: number,
  seed: number,
  center: [number, number, number] = [0, 0, 0],
) {
  const origin = new THREE.Vector3(...center)
  const geometry = new THREE.IcosahedronGeometry(1, 0)
  const material = new THREE.MeshLambertMaterial({
    color,
    transparent: true,
    opacity: 0.36,
  })
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.position.copy(origin)
  mesh.frustumCulled = false
  // Per-grain immutable parameters; the GPU supplies orbital translation, tumbling
  // and correct inverse-scale normals. Animation changes a single uniform per belt.
  const profile = Array.from({ length: count }, (_, i) => {
    const s = seed + i * 9
    return {
      radius: radius + (random(s) - 0.5) * (radius < 3 ? 0.32 : 0.55),
      phase: random(s + 1) * Math.PI * 2,
      inclination: (radius < 3 ? 0.42 : -0.56) + (random(s + 2) - 0.5) * 0.7,
      ascending: (radius < 3 ? 0.1 : 0.22) + (random(s + 3) - 0.5) * 1.25,
      speed: 0.003 + random(s + 4) * 0.009,
      size: 0.012 + random(s + 5) * 0.023,
      rx: random(s + 6) * Math.PI,
      ry: random(s + 7) * Math.PI,
      stretch: 0.65 + random(s + 8) * 0.65,
    }
  })
  const basisX = new Float32Array(count * 3),
    basisY = new Float32Array(count * 3),
    motion = new Float32Array(count * 4),
    scales = new Float32Array(count * 3)
  profile.forEach((p, i) => {
    basisX.set(orbitPoint(p.radius, 0, p.inclination, p.ascending), i * 3)
    basisY.set(
      orbitPoint(p.radius, Math.PI / 2, p.inclination, p.ascending),
      i * 3,
    )
    motion.set([p.phase, p.speed, p.rx, p.ry], i * 4)
    scales.set([p.size, p.size * p.stretch, p.size * 0.8], i * 3)
  })
  geometry.setAttribute(
    'beltBasisX',
    new THREE.InstancedBufferAttribute(basisX, 3),
  )
  geometry.setAttribute(
    'beltBasisY',
    new THREE.InstancedBufferAttribute(basisY, 3),
  )
  geometry.setAttribute(
    'beltMotion',
    new THREE.InstancedBufferAttribute(motion, 4),
  )
  geometry.setAttribute(
    'beltScale',
    new THREE.InstancedBufferAttribute(scales, 3),
  )
  const beltTime = { value: 0 }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.beltTime = beltTime
    shader.vertexShader =
      `
      uniform float beltTime;
      attribute vec3 beltBasisX;
      attribute vec3 beltBasisY;
      attribute vec4 beltMotion;
      attribute vec3 beltScale;
      vec3 beltRotate(vec3 v){
        float ax=beltMotion.z+beltTime*.015, ay=beltMotion.w+beltTime*.018;
        float cx=cos(ax),sx=sin(ax),cy=cos(ay),sy=sin(ay);
        vec3 w=vec3(cy*v.x+sy*v.z,v.y,-sy*v.x+cy*v.z);
        return vec3(w.x,cx*w.y-sx*w.z,sx*w.y+cx*w.z);
      }
    ` + shader.vertexShader
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
      objectNormal=beltRotate(objectNormal/beltScale);
    `,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      float phase=beltMotion.x+beltMotion.y*beltTime;
      transformed=beltRotate(position*beltScale)+beltBasisX*cos(phase)+beltBasisY*sin(phase);
    `,
      )
  }
  material.customProgramCacheKey = () => 'landing-belt-v1'
  // At overview scale individual grains occupy only a few physical pixels.
  // A shaded analytic sprite reproduces their small irregular silhouette; when
  // inspecting close up, switch the entire belt back to the exact 3D mesh.
  const pointGeometry = new THREE.BufferGeometry()
  pointGeometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(count * 3), 3),
  )
  pointGeometry.setAttribute('beltBasisX', new THREE.BufferAttribute(basisX, 3))
  pointGeometry.setAttribute('beltBasisY', new THREE.BufferAttribute(basisY, 3))
  pointGeometry.setAttribute('beltMotion', new THREE.BufferAttribute(motion, 4))
  pointGeometry.setAttribute('beltScale', new THREE.BufferAttribute(scales, 3))
  const pointUniforms = {
    beltTime,
    pixelScale: { value: 1 },
    beltColor: { value: new THREE.Color(color) },
    beltOpacity: { value: 0.36 },
    ambient: { value: 0.37 },
  }
  const pointMaterial = new THREE.ShaderMaterial({
    uniforms: pointUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec3 beltBasisX;
      attribute vec3 beltBasisY;
      attribute vec4 beltMotion;
      attribute vec3 beltScale;
      uniform float beltTime;
      uniform float pixelScale;
      varying vec3 lightDirection;
      varying float angle;
      varying float aspect;
      void main(){
        float phase=beltMotion.x+beltMotion.y*beltTime;
        vec3 center=beltBasisX*cos(phase)+beltBasisY*sin(phase);
        vec4 view=modelViewMatrix*vec4(center,1.0);
        gl_Position=projectionMatrix*view;
        gl_PointSize=max(1.0,2.0*max(max(beltScale.x,beltScale.y),beltScale.z)*pixelScale/max(.03,-view.z));
        lightDirection=normalize((viewMatrix*vec4(-center,0.0)).xyz);
        angle=beltMotion.z+beltTime*.015;
        aspect=clamp(beltScale.y/max(beltScale.x,beltScale.y),.65,1.);
      }
    `,
    fragmentShader: `
      uniform vec3 beltColor;
      uniform float beltOpacity;
      uniform float ambient;
      varying vec3 lightDirection;
      varying float angle;
      varying float aspect;
      void main(){
        vec2 q=gl_PointCoord*2.0-1.0;
        float c=cos(angle),s=sin(angle);
        q=mat2(c,-s,s,c)*q;
        q.y/=aspect;
        float d=length(q),a=atan(q.y,q.x);
        float edge=.78+.15*cos(a*5.0);
        float coverage=1.-smoothstep(edge-.15,edge+.10,d);
        if(coverage<.02)discard;
        vec3 norm=normalize(vec3(q.x,-q.y,sqrt(max(0.,1.-d*d))));
        float lit=ambient+.98*max(0.,dot(norm,lightDirection));
        gl_FragColor=vec4(beltColor*lit,beltOpacity*coverage);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const sprites = new THREE.Points(pointGeometry, pointMaterial)
  sprites.position.copy(origin)
  sprites.frustumCulled = false
  const update = (seconds: number) => {
    beltTime.value = seconds
  }
  const setLOD = (camera: THREE.PerspectiveCamera, deviceHeight: number) => {
    const scale =
      deviceHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
    pointUniforms.pixelScale.value = scale
    const nearest = Math.max(
      0.03,
      camera.position.distanceTo(origin) - radius - 0.5,
    )
    // Hysteresis prevents visible switching at the inspection threshold.
    const pixels = (0.092 * scale) / nearest
    const useMesh = mesh.visible ? pixels > 7.0 : pixels > 8.0
    mesh.visible = useMesh
    sprites.visible = !useMesh
  }
  /** hitDistance samples the actual drifting belt in projected screen space for aggregate zone selection. */
  const hitDistance = (
    camera: THREE.Camera,
    x: number,
    y: number,
    width: number,
    height: number,
    seconds: number,
  ) => {
    let nearest = Infinity
    const point = new THREE.Vector3()
    for (let i = 0; i < profile.length; i += 4) {
      const p = profile[i]
      const phase = p.phase + p.speed * seconds,
        c = Math.cos(phase),
        s = Math.sin(phase)
      point
        .set(
          basisX[i * 3] * c + basisY[i * 3] * s,
          basisX[i * 3 + 1] * c + basisY[i * 3 + 1] * s,
          basisX[i * 3 + 2] * c + basisY[i * 3 + 2] * s,
        )
        .add(origin)
        .project(camera)
      if (point.z < -1 || point.z > 1) continue
      nearest = Math.min(
        nearest,
        Math.hypot(((point.x - x) * width) / 2, ((point.y - y) * height) / 2),
      )
    }
    return nearest
  }
  const highlight = (selected: boolean) => {
    material.opacity = selected ? 0.76 : 0.36
    pointUniforms.beltOpacity.value = material.opacity
  }
  update(0)
  return { mesh, sprites, update, hitDistance, highlight, setLOD }
}

/** solarWind draws a sparse, gently expanding point field from the symbolic creator. */
export function solarWind() {
  const count = 44
  const geometry = new THREE.BufferGeometry()
  const positions = new THREE.BufferAttribute(new Float32Array(count * 6), 3)
  const colors = new THREE.BufferAttribute(new Float32Array(count * 6), 3)
  // Each line has two static endpoint records sharing direction and phase.
  // The GPU evaluates the original radius and decay at draw time;
  // no per-frame position/color buffer uploads.
  const direction = new Float32Array(count * 6)
  const motion = new Float32Array(count * 6)
  for (let i = 0; i < count; i++) {
    const z = 1 - (2 * (i + 0.5)) / count,
      a = i * 2.39996323
    const x = Math.sqrt(1 - z * z) * Math.cos(a),
      horizontalZ = Math.sqrt(1 - z * z) * Math.sin(a)
    for (let j = 0; j < 2; j++) {
      const k = (i * 2 + j) * 3
      direction.set([x, z, horizontalZ], k)
      motion.set([(i * 0.61803399) % 1, 0.09 + (i % 5) * 0.006, j], k)
    }
  }
  geometry.setAttribute('position', positions)
  geometry.setAttribute('color', colors)
  geometry.setAttribute(
    'windDirection',
    new THREE.BufferAttribute(direction, 3),
  )
  geometry.setAttribute('windMotion', new THREE.BufferAttribute(motion, 3))
  const material = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const points = new THREE.LineSegments(geometry, material)
  points.frustumCulled = false
  const windTime = { value: 0 }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = windTime
    shader.vertexShader =
      'uniform float windTime;attribute vec3 windDirection;attribute vec3 windMotion;\n' +
      shader.vertexShader
    shader.vertexShader = shader.vertexShader.replace(
      '#include <color_vertex>',
      `#include <color_vertex>
      float windT=fract(windMotion.x+windTime*windMotion.y);
      float glow=pow(max(0.0,sin(windT*3.14159265358979)),.65);
      vColor.rgb=mix(vec3(.08,.05,.01),vec3(.78,.51,.1),windMotion.z)*glow;`,
    )
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      float radius=.48+windT*8.25;
      float tail=max(.45,radius-(.1+windT*.24));
      transformed=windDirection*mix(tail,radius,windMotion.z);`,
    )
  }
  const update = (seconds: number) => {
    windTime.value = seconds
  }
  return { points, update }
}

/** solarCorona sketches a few fine magnetic plasma loops just above the visible limb. */
export function solarCorona(radius: number) {
  const coords: number[] = [],
    colors: number[] = []
  for (let i = 0; i < 9; i++) {
    const azimuth = i * 2.39996323,
      polar = 0.65 + (i % 4) * 0.65
    const normal = new THREE.Vector3(
      Math.sin(polar) * Math.cos(azimuth),
      Math.cos(polar),
      Math.sin(polar) * Math.sin(azimuth),
    )
    const tangent = new THREE.Vector3(-Math.sin(azimuth), 0, Math.cos(azimuth))
    const color = new THREE.Color(i % 3 === 0 ? 0xff8b25 : 0xffd36a)
    let previous: THREE.Vector3 | null = null
    for (let j = 0; j < 24; j++) {
      const t = j / 23,
        theta = (t - 0.5) * 0.59,
        altitude = Math.sin(t * Math.PI) * radius * (0.12 + (i % 3) * 0.08)
      const point = normal
        .clone()
        .multiplyScalar(Math.cos(theta) * (radius + altitude))
        .addScaledVector(tangent, Math.sin(theta) * (radius + altitude))
      if (previous) {
        coords.push(...previous.toArray(), ...point.toArray())
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b)
      }
      previous = point
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  return new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  )
}

/** An original ISS-inspired station: silver pressurized modules, a truss and
 * four paired blue solar wings. Vertex colors batch the complete station into
 * one draw. The supplied natural-body radius bounds all details and picking. */
export function spaceStation(radius: number) {
  const parts: THREE.BufferGeometry[] = []
  function part(geometry: THREE.BufferGeometry, color: number) {
    const rgb = new THREE.Color(color)
    const colors = new Float32Array(geometry.getAttribute('position').count * 3)
    for (let i = 0; i < colors.length; i += 3)
      colors.set([rgb.r, rgb.g, rgb.b], i)
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    parts.push(geometry)
  }
  const silver = 0xd9e3eb,
    truss = 0x81939d,
    blue = 0x3976b8
  part(new THREE.BoxGeometry(1.75, 0.065, 0.075), truss)
  // Cylinder axes run along the modules' docking direction.
  for (const z of [-0.26, 0, 0.26]) {
    part(
      new THREE.CylinderGeometry(0.11, 0.11, 0.25, 10)
        .rotateX(Math.PI / 2)
        .translate(0, 0, z),
      silver,
    )
  }
  for (const x of [-0.2, 0.2]) {
    part(
      new THREE.CylinderGeometry(0.075, 0.075, 0.23, 8)
        .rotateZ(Math.PI / 2)
        .translate(x, 0, 0),
      silver,
    )
  }
  for (const x of [-0.73, -0.44, 0.44, 0.73]) {
    part(new THREE.BoxGeometry(0.045, 0.035, 1.02).translate(x, 0, 0), truss)
    for (const z of [-0.28, 0.28]) {
      part(new THREE.BoxGeometry(0.215, 0.025, 0.48).translate(x, 0, z), blue)
      // Deliberate low-cost, contrasting module borders and cell divisions.
      part(new THREE.BoxGeometry(0.012, 0.035, 0.48).translate(x, 0, z), silver)
      for (const dz of [-0.12, 0, 0.12]) {
        part(
          new THREE.BoxGeometry(0.215, 0.035, 0.009).translate(x, 0, z + dz),
          truss,
        )
      }
    }
  }
  const geometry = mergeGeometries(parts)
  parts.forEach((p) => p.dispose())
  geometry.scale(radius, radius, radius)
  const station = new THREE.Mesh(
    geometry,
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      emissive: 0x44566e,
      emissiveIntensity: 0.35,
    }),
  )
  station.rotation.set(0.48, 0.2, -0.24)
  return station
}

/** voyagerProbe creates a tiny original dish-and-boom silhouette for the NASA homage. */
export function voyagerProbe() {
  const group = new THREE.Group()
  const metal = new THREE.MeshStandardMaterial({
    color: 0xcac5b4,
    roughness: 0.62,
    metalness: 0.25,
  })
  const gold = new THREE.MeshStandardMaterial({
    color: 0xc39250,
    roughness: 0.76,
  })
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(
      0.15,
      18,
      8,
      0,
      Math.PI * 2,
      Math.PI * 0.64,
      Math.PI * 0.36,
    ),
    metal,
  )
  dish.rotation.x = Math.PI
  group.add(dish)
  const bus = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 0.1), gold)
  bus.position.y = -0.13
  group.add(bus)
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.19, 6),
    metal,
  )
  mast.position.y = 0.065
  group.add(mast)
  const boom = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, 0.32, 6),
    metal,
  )
  boom.rotation.z = Math.PI * 0.46
  boom.position.set(0.17, -0.13, 0)
  group.add(boom)
  group.rotation.set(0.65, 0, 0.6)
  return group
}

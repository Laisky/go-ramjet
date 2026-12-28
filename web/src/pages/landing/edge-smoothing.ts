import * as THREE from 'three'

const maxRegions = 48
const sides = 10
const perRing = (sides + 1) * 2

/** Smoothed marks a scene object whose outline needs smoothing. solid is the radius
 * of an opaque sphere at its origin, or 0. Nothing inside that sphere has an edge, so
 * its surface is skipped and keeps its exact texture. */
export type Smoothed = { object: THREE.Object3D; solid: number }

/** partsOf lists an object's meshes and lines with the distance that each extends
 * from the object's origin, in world units. Pointer hit volumes and round point
 * sprites have no hard edges and are left out. */
function partsOf(root: THREE.Object3D) {
  root.updateWorldMatrix(true, true)
  const origin = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld)
  const center = new THREE.Vector3()
  const parts: { part: THREE.Object3D; reach: number }[] = []
  root.traverse((part) => {
    const { geometry } = part as THREE.Mesh
    if (!geometry || part instanceof THREE.Points) return
    if (part.userData.nodeId || part.userData.routeId) return
    if (!geometry.boundingSphere) geometry.computeBoundingSphere()
    const { boundingSphere } = geometry
    if (!boundingSphere) return
    center.copy(boundingSphere.center).applyMatrix4(part.matrixWorld)
    const radius = boundingSphere.radius * part.matrixWorld.getMaxScaleOnAxis()
    parts.push({ part, reach: center.distanceTo(origin) + radius })
  })
  return parts
}

/** edgeSmoothing replaces whole-canvas multisampling on CPU rasterizers. It copies
 * the finished frame, then revisits only a thin screen ring around each outline and
 * blends pixels that lie on a luminance edge (the FXAA approach). Working on the
 * encoded canvas output keeps colors and blending identical to the multisampled
 * path. objects are the scene's solid shapes. */
export function edgeSmoothing(objects: Smoothed[]) {
  const targets = objects
    .slice(0, maxRegions)
    .map(({ object, solid }) => ({ object, solid, parts: partsOf(object) }))
  const size = new THREE.Vector2()
  let frame: THREE.FramebufferTexture | null = null
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      frame: { value: null },
      texel: { value: new THREE.Vector2() },
      pixel: { value: 0 },
    },
    // region holds the view-space center and outer radius, solid the inner radius.
    // The outline of a sphere is a circle in 3D, so projecting that circle follows
    // the stretched outline near the canvas border exactly.
    vertexShader: `
      precision highp float;
      uniform mat4 projectionMatrix;
      uniform float pixel;
      in vec3 position;
      in vec4 region;
      in float solid;
      void main(){
        float away=length(region.xyz);
        if(region.w>=away*.95){ gl_Position=vec4(position.xy*position.z*2.0,0.0,1.0); return; }
        vec3 facing=region.xyz/away;
        vec3 side=normalize(cross(facing,abs(facing.y)<.9?vec3(0,1,0):vec3(1,0,0)));
        float radius=mix(solid,region.w,position.z);
        float ratio=radius/away;
        vec3 middle=region.xyz-facing*radius*ratio;
        float margin=3.0*pixel*away;
        float around=radius*sqrt(1.0-ratio*ratio);
        // Spheres are polygons: their outline lies up to 1.3% inside the circle.
        around=position.z>.5?(around+margin)*${(1 / Math.cos(Math.PI / sides)).toFixed(5)}:max(0.0,around*.987-margin);
        gl_Position=projectionMatrix*vec4(middle+(side*position.x+cross(side,facing)*position.y)*around,1.0);
      }`,
    fragmentShader: `
      precision highp float;
      uniform sampler2D frame;
      uniform vec2 texel;
      out vec4 color;
      float luma(vec3 c){ return dot(c,vec3(.299,.587,.114)); }
      void main(){
        ivec2 p=ivec2(gl_FragCoord.xy);
        ivec2 last=textureSize(frame,0)-1;
        float m=luma(texelFetch(frame,p,0).rgb);
        float nw=luma(texelFetch(frame,clamp(p+ivec2(-1,1),ivec2(0),last),0).rgb);
        float ne=luma(texelFetch(frame,clamp(p+ivec2(1,1),ivec2(0),last),0).rgb);
        float sw=luma(texelFetch(frame,clamp(p+ivec2(-1,-1),ivec2(0),last),0).rgb);
        float se=luma(texelFetch(frame,clamp(p+ivec2(1,-1),ivec2(0),last),0).rgb);
        float low=min(m,min(min(nw,ne),min(sw,se)));
        float high=max(m,max(max(nw,ne),max(sw,se)));
        if(high-low<max(.045,high*.14))discard;
        vec2 along=vec2((sw+se)-(nw+ne),(nw+sw)-(ne+se));
        float reduce=max((nw+ne+sw+se)*.03125,.0078125);
        float scale=1.0/(min(abs(along.x),abs(along.y))+reduce);
        // Two samples half a pixel apart along the edge at most. A longer FXAA search
        // is smoother but widens the outline and matches multisampling less well.
        along=clamp(along*scale/6.0,vec2(-.5),vec2(.5))*texel;
        vec2 uv=gl_FragCoord.xy*texel;
        color=vec4(.5*(texture(frame,uv-along).rgb+texture(frame,uv+along).rgb),1.0);
      }`,
  })
  // All rings share one plain draw. SwiftShader runs an instanced draw as one full
  // draw per instance, which costs more than the few repeated attributes here.
  const rings = new THREE.BufferGeometry()
  const corners = Array.from({ length: maxRegions * perRing }, (_, i) => {
    const angle = (((i % perRing) >> 1) / sides) * Math.PI * 2
    // x and y hold the direction; z is 0 on the inner and 1 on the outer edge.
    return [Math.cos(angle), Math.sin(angle), i % 2]
  })
  rings.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(corners.flat(), 3),
  )
  rings.setIndex(
    Array.from({ length: maxRegions * sides * 2 }, (_, i) => {
      const first = Math.floor(i / (sides * 2)) * perRing + (i % (sides * 2))
      return [first, first + 1, first + 2]
    }).flat(),
  )
  const regions = new THREE.BufferAttribute(
    new Float32Array(maxRegions * perRing * 4),
    4,
  ).setUsage(THREE.DynamicDrawUsage)
  const solids = new THREE.BufferAttribute(
    new Float32Array(maxRegions * perRing),
    1,
  ).setUsage(THREE.DynamicDrawUsage)
  rings.setAttribute('region', regions)
  rings.setAttribute('solid', solids)
  const mesh = new THREE.Mesh(rings, material)
  mesh.frustumCulled = false
  const pass = new THREE.Scene()
  pass.add(mesh)

  const frustum = new THREE.Frustum()
  const projection = new THREE.Matrix4()
  const sphere = new THREE.Sphere()

  /** placeRegions writes one ring per object on screen and returns the count.
   * Overlaps are harmless: every pixel reads the same frame copy. */
  const placeRegions = (camera: THREE.PerspectiveCamera): number => {
    projection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    )
    frustum.setFromProjectionMatrix(projection)
    let count = 0
    for (const { object, solid, parts } of targets) {
      if (!object.visible) continue
      sphere.radius = 0
      for (const { part, reach } of parts)
        if (part.visible && part.parent?.visible !== false)
          sphere.radius = Math.max(sphere.radius, reach)
      sphere.center.setFromMatrixPosition(object.matrixWorld)
      if (sphere.radius === 0 || !frustum.intersectsSphere(sphere)) continue
      sphere.center.applyMatrix4(camera.matrixWorldInverse)
      const { x, y, z } = sphere.center
      for (let i = count * perRing; i < (count + 1) * perRing; i++) {
        regions.setXYZW(i, x, y, z, sphere.radius)
        solids.setX(i, solid)
      }
      count++
    }
    return count
  }

  return {
    /** apply smooths the frame that renderer has just drawn to its canvas. */
    apply(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      renderer.getDrawingBufferSize(size)
      const count = placeRegions(camera)
      if (count === 0) return
      rings.setDrawRange(0, count * sides * 6)
      regions.needsUpdate = true
      solids.needsUpdate = true
      // Height of one pixel at distance 1.
      material.uniforms.pixel.value =
        2 / (camera.projectionMatrix.elements[5] * size.y)
      if (frame?.image.width !== size.x || frame.image.height !== size.y) {
        frame?.dispose()
        frame = new THREE.FramebufferTexture(size.x, size.y)
        frame.minFilter = THREE.LinearFilter
        frame.magFilter = THREE.LinearFilter
        material.uniforms.frame.value = frame
        material.uniforms.texel.value.set(1 / size.x, 1 / size.y)
      }
      renderer.copyFramebufferToTexture(frame)
      const autoClear = renderer.autoClear
      renderer.autoClear = false
      renderer.render(pass, camera)
      renderer.autoClear = autoClear
    },
    /** dispose releases the frame copy, program and rings. */
    dispose() {
      frame?.dispose()
      material.dispose()
      rings.dispose()
    },
  }
}

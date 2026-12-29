/** project maps a 3D model coordinate through a yaw/pitch perspective camera. */
export function project(
  pos: readonly number[],
  yaw: number,
  pitch: number,
  zoom: number,
) {
  const [x, y, z] = pos
  const a = x * Math.cos(yaw) - z * Math.sin(yaw),
    b = x * Math.sin(yaw) + z * Math.cos(yaw)
  const c = y * Math.cos(pitch) - b * Math.sin(pitch),
    depth = y * Math.sin(pitch) + b * Math.cos(pitch)
  const scale = (zoom * 12) / (12 - depth)
  return { x: 400 + a * 50 * scale, y: 235 - c * 50 * scale, depth, scale }
}

/** orbitPoint returns an XYZ point in an independently inclined circular orbital plane. */
export function orbitPoint(
  radius: number,
  phase: number,
  inclination: number,
  ascending: number,
): [number, number, number] {
  const x = radius * Math.cos(phase)
  const y = radius * Math.sin(phase) * Math.cos(inclination)
  const z = radius * Math.sin(phase) * Math.sin(inclination)
  return [
    x * Math.cos(ascending) - y * Math.sin(ascending),
    x * Math.sin(ascending) + y * Math.cos(ascending),
    z,
  ]
}

/** orbitNormal returns the normal of the orbital plane for geometry tests and projection. */
export function orbitNormal(
  inclination: number,
  ascending: number,
): [number, number, number] {
  return [
    Math.sin(inclination) * Math.sin(ascending),
    -Math.sin(inclination) * Math.cos(ascending),
    Math.cos(inclination),
  ]
}

/** overviewDistance keeps a conceptual horizontal half-span inside a perspective viewport. */
export function overviewDistance(
  aspect: number,
  fov: number,
  halfSpan: number,
  minimum: number,
): number {
  const halfAngle = (fov * Math.PI) / 360
  return Math.min(
    40,
    Math.max(
      minimum,
      halfSpan / (Math.tan(halfAngle) * Math.max(0.55, aspect)),
    ),
  )
}

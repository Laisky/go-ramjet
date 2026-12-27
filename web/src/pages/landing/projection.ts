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

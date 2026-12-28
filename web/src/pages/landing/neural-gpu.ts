/** GPU-procedural original filament field; interactive anchors stay Canvas2D. */
export function neuralGPU(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl) return null
  const compile = (kind: number, source: string) => {
    const shader = gl.createShader(kind)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) ?? 'shader failed')
    return shader
  }
  const vertex = compile(
    gl.VERTEX_SHADER,
    `#version 300 es
precision highp float;
uniform vec2 size;
uniform float time;
uniform int selected;
uniform vec3 primary;
uniform vec3 highlight;
out vec4 col;
out float across;
vec3 point(float angle,float strand){
  float v=strand*6.28318530718/21.0;
  float r=1.0+.29*sin(2.0*angle+v+time*.22)+.1*cos(5.0*angle-v);
  float x=r*cos(angle);
  float y=(.7+.09*cos(v))*r*sin(angle)+.12*sin(3.0*angle+v);
  float z=.4*sin(2.0*angle+v)+.19*cos(angle*3.0-v);
  float yaw=.28*sin(time*.19),pitch=.25+.11*sin(time*.15);
  float a=x*cos(yaw)-z*sin(yaw),b=x*sin(yaw)+z*cos(yaw);
  float c=y*cos(pitch)-b*sin(pitch),d=y*sin(pitch)+b*cos(pitch);
  float scale=min(size.x,size.y)*.38/(1.0-d*.18);
  return vec3(size.x*.5+a*scale,size.y*.51+c*scale,d);
}
void main(){
  int strand=gl_InstanceID/78;
  float a=float(gl_InstanceID-strand*78)*6.28318530718/78.0;
  vec3 p=point(a,float(strand)),q=point(a+6.28318530718/78.0,float(strand));
  bool signal=strand==selected*3;
  bool endPoint=gl_VertexID==1||gl_VertexID==2||gl_VertexID==4;
  float side=(gl_VertexID==0||gl_VertexID==1||gl_VertexID==3)?-1.0:1.0;
  vec2 d=normalize(q.xy-p.xy), normal=vec2(-d.y,d.x);
  float halfWidth=signal?.525:.275;
  float cover=halfWidth+.55;
  vec2 pos=(endPoint?q.xy:p.xy)+normal*side*cover;
  gl_Position=vec4(pos.x/size.x*2.0-1.0,1.0-pos.y/size.y*2.0,0.0,1.0);
  across=side*cover;
  col=vec4(signal?highlight:primary,signal?.62:clamp(.14+(p.z+q.z)*.065,.06,.31));
}
`,
  )
  const fragment = compile(
    gl.FRAGMENT_SHADER,
    `#version 300 es
precision mediump float;
in vec4 col;
in float across;
out vec4 fragColor;
void main(){float halfWidth=col.a>.5?.525:.275;float a=col.a*clamp(halfWidth+.5-abs(across),0.0,1.0);fragColor=vec4(col.rgb*a,a);}
`,
  )
  const program = gl.createProgram()!
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? 'link failed')
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  const us = Object.fromEntries(
    ['size', 'time', 'selected', 'primary', 'highlight'].map((k) => [
      k,
      gl.getUniformLocation(program, k),
    ]),
  )
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.useProgram(program)
  gl.clearColor(0, 0, 0, 0)
  let previousWidth = 0,
    previousHeight = 0,
    previousCSSWidth = 0,
    previousCSSHeight = 0,
    previousSelected = -1,
    previousPrimary = '',
    previousHighlight = ''
  const color = (hex: string) =>
    [
      parseInt(hex.slice(1, 3), 16) / 255,
      parseInt(hex.slice(3, 5), 16) / 255,
      parseInt(hex.slice(5, 7), 16) / 255,
    ] as [number, number, number]
  return {
    draw(
      time: number,
      width: number,
      height: number,
      selected: number,
      primary: string,
      highlight: string,
    ) {
      if (
        previousWidth !== canvas.width ||
        previousHeight !== canvas.height ||
        previousCSSWidth !== width ||
        previousCSSHeight !== height
      ) {
        previousWidth = canvas.width
        previousHeight = canvas.height
        previousCSSWidth = width
        previousCSSHeight = height
        gl.viewport(0, 0, canvas.width, canvas.height)
        gl.uniform2f(us.size, width, height)
      }
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform1f(us.time, time)
      if (previousSelected !== selected) {
        previousSelected = selected
        gl.uniform1i(us.selected, selected)
      }
      if (previousPrimary !== primary) {
        previousPrimary = primary
        gl.uniform3f(us.primary, ...color(primary))
      }
      if (previousHighlight !== highlight) {
        previousHighlight = highlight
        gl.uniform3f(us.highlight, ...color(highlight))
      }
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, (width < 320 ? 15 : 21) * 78)
    },
    dispose() {
      gl.deleteProgram(program)
    },
  }
}

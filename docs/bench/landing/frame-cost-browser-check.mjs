import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { installAblations, parseVariant } from './frame-cost-options.mjs'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')

// A tiny local WebGL2 scene: one 3-index draw and one array draw.
const fixture = '<!doctype html><canvas id="fixture"></canvas>'
const server = createServer((_req, res) => {
  res.writeHead(200, {'Content-Type':'text/html'})
  res.end(fixture)
})
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
const url = 'http://127.0.0.1:' + server.address().port + '/?fixture=1'
const browser = await chromium.launch({executablePath:process.env.CHROME_BIN || '/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
try {
  for (const [hash, count] of [['',2],['#skip3',1],['#nodraw',0],['#extradraws',4]]) {
    const page = await browser.newPage()
    await page.addInitScript(() => {
      window.calls = 0
      const proto = WebGL2RenderingContext.prototype
      for (const key of ['drawElements','drawArrays']) {
        const original = proto[key]
        proto[key] = function(...args) { window.calls++; return original.apply(this,args) }
      }
    })
    await page.addInitScript(installAblations)
    await page.goto(parseVariant('fixture='+url+hash).url)
    const actual = await page.evaluate(() => {
      const gl = document.querySelector('canvas').getContext('webgl2')
      const vertex=gl.createShader(gl.VERTEX_SHADER), fragment=gl.createShader(gl.FRAGMENT_SHADER)
      gl.shaderSource(vertex, '#version 300 es\nvoid main(){gl_Position=vec4(float(gl_VertexID==1),float(gl_VertexID==2),0,1);}')
      gl.shaderSource(fragment, '#version 300 es\nprecision mediump float;out vec4 color;void main(){color=vec4(1);}')
      gl.compileShader(vertex);gl.compileShader(fragment)
      const program=gl.createProgram();gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);gl.useProgram(program)
      const index=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array([0,1,2]),gl.STATIC_DRAW)
      gl.drawElements(gl.TRIANGLES,3,gl.UNSIGNED_SHORT,0)
      gl.drawArrays(gl.TRIANGLES,0,3)
      return {calls:window.calls,hash:location.hash,search:location.search,error:gl.getError()}
    })
    // skip3 intentionally filters all draw methods whose count argument is 3;
    // the array draw has first=0, count=3, preserving original behavior.
    assert.deepEqual(actual,{calls:count,hash:'',search:'?fixture=1',error:0})
    await page.close()
  }
  console.log('PASS actual local WebGL2 normal, bounded skip, no draws, extra draws; URL state preserved')
} finally {
  await browser.close()
  await new Promise(resolve=>server.close(resolve))
}

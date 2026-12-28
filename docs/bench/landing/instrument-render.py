#!/usr/bin/env python3
"""Instrument a disposable checkout ONLY. Never ship these timers in production."""
from pathlib import Path
import sys
p=Path(sys.argv[1] if len(sys.argv)>1 else 'web/src/pages/landing/planet-scene.tsx')
s=p.read_text()
if '__landingPerf' in s: raise SystemExit('already instrumented')
def replace(old,new):
 global s
 if old not in s: raise SystemExit('missing instrumentation anchor: '+old)
 s=s.replace(old,new,1)
replace('    let previousActive =', '''    const perf = {
      frames: [] as Record<string,number>[],
      raf: [] as number[],
      gpu: [] as number[],
      context: '',
      gpuSupported: false,
    }
    const gl = renderer.getContext() as WebGL2RenderingContext
    const debug = gl.getExtension('WEBGL_debug_renderer_info')
    perf.context = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : 'unknown'
    const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2')
    perf.gpuSupported=!!ext
    const queries: WebGLQuery[]=[]
    const perfGlobal=window as unknown as {__landingPerf:typeof perf;__landingPerfUncap:boolean}
    perfGlobal.__landingPerf=perf
    let perfLastRaf=0
    let previousActive =''')
replace('      const delta =', '''      if(perfLastRaf)perf.raf.push(now-perfLastRaf)
      perfLastRaf=now
      const delta =''')
# Before pass 3 the frame limit was inline; since then a pacer decides it.
if 'const due = frameDue(now)' in s:
 replace('      if (!dirty || !due) return','      if (!dirty || (!perfGlobal.__landingPerfUncap && !due)) return')
else:
 replace('      if (!dirty || now - lastDraw < 32) return','      if (!dirty || (!perfGlobal.__landingPerfUncap && now-lastDraw<32)) return')
replace('      const positions = new Map<string, THREE.Vector3>()','      const perfStart=performance.now()\n      const positions = new Map<string, THREE.Vector3>()')
replace('      sunTime.value = time','      const perfAfterBodies=performance.now()\n      sunTime.value = time')
replace('      for (const link of links) {\n        const a = positions.get(link.a)!','      const perfAfterBelts=performance.now()\n      for (const link of links) {\n        const a = positions.get(link.a)!')
smoothing='      smoothing?.apply(renderer, camera)\n'
if smoothing not in s: smoothing=''
replace('      renderer.render(scene, camera)\n'+smoothing+'      labels.render(scene, camera)','''      const perfAfterUpdate=performance.now()
      if(ext){
        for(let i=queries.length-1;i>=0;i--){
          const q=queries[i]
          if(gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE)){if(!gl.getParameter(ext.GPU_DISJOINT_EXT))perf.gpu.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);gl.deleteQuery(q);queries.splice(i,1)}
        }
      }
      const q=ext&&queries.length<8?gl.createQuery():null
      if(q&&ext)gl.beginQuery(ext.TIME_ELAPSED_EXT,q)
      renderer.render(scene,camera)
'''+smoothing+'''      if(q&&ext){gl.endQuery(ext.TIME_ELAPSED_EXT);queries.push(q)}
      const perfAfterRender=performance.now()
      labels.render(scene,camera)
      const perfAfterLabels=performance.now()''')
replace('      element.dataset.visibleOrbits = String(\n        [...orbits.values()].filter((orbit) => orbit.visible).length,\n      )','''      element.dataset.visibleOrbits = String(
        [...orbits.values()].filter((orbit) => orbit.visible).length,
      )
      perf.frames.push({cpu:performance.now()-perfStart,bodies:perfAfterBodies-perfStart,belts:perfAfterBelts-perfAfterBodies,links:perfAfterUpdate-perfAfterBelts,submit:perfAfterRender-perfAfterUpdate,labels:perfAfterLabels-perfAfterRender,calls:renderer.info.render.calls,triangles:renderer.info.render.triangles})''')
p.write_text(s)

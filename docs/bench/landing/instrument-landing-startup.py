#!/usr/bin/env python3
"""Disposable checkouts only: time hero callbacks and exact texture preparation."""
from pathlib import Path
import sys

root=Path(sys.argv[1] if len(sys.argv)>1 else '.')
hero=root/'web/src/pages/landing/neural-interface.tsx'
source=hero.read_text()
assert '__neuralPerf' not in source
source=source.replace('      lastDraw = now','      const perfStart=performance.now()\n      lastDraw = now',1)
source=source.replace("      element.dataset.motion = moving ? 'animated' : 'still'","      element.dataset.motion = moving ? 'animated' : 'still'\n      ;((window as unknown as {__neuralPerf?:number[]}).__neuralPerf??=[]).push(performance.now()-perfStart)",1)
hero.write_text(source)

texture=root/'web/src/pages/landing/world-texture.ts'
source=texture.read_text()
assert '__texturePerf' not in source
source=source.replace('export function worldTexture(style: World) {','export function worldTexture(style: World) {\n  const testStart=performance.now()',1)
if 'preloadWorldTextures' in source:
    source=source.replace('loading = (async () => {','loading = (async () => {\n      const perfStart=performance.now()',1)
    source=source.replace('        abort.abort()\n      }\n    })()','        abort.abort()\n        ;(window as unknown as {__atlasPreload?:number}).__atlasPreload=performance.now()-perfStart\n      }\n    })()',1)
    anchor='  const texture = new THREE.CanvasTexture(canvas)'
    pixels='ctx.getImageData(0,0,256,128).data'
else:
    anchor='  ctx.putImageData(image, 0, 0)'
    pixels='image.data'
assert anchor in source
source=source.replace(anchor, f'''  const time=performance.now()-testStart
  let hash=2166136261
  for(const b of {pixels}){{hash=Math.imul(hash^b,16777619)}}
  ;((window as unknown as {{__texturePerf?:{{style:string,ms:number,hash:number}}[]}}).__texturePerf??=[]).push({{style,ms:time,hash:hash>>>0}})
'''+anchor,1)
texture.write_text(source)

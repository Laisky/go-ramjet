#!/usr/bin/env python3
"""Diagnostic-only visibility ablations after instrument-render.py. Never ship."""
from pathlib import Path
import sys
p=Path(sys.argv[1] if len(sys.argv)>1 else 'web/src/pages/landing/planet-scene.tsx')
s=p.read_text()
s=s.replace('antialias: true,','antialias: !new URLSearchParams(location.search).has("noAA"),',1)
anchor='      renderer.render(scene,camera)'
assert anchor in s
s=s.replace(anchor,'''      const layer=(window as unknown as {__ablation?:string}).__ablation
      const hidden: THREE.Object3D[] = []
      if(layer==="sun") hidden.push(bodies.get("owner")!.group)
      if(layer==="bodies") hidden.push(...[...bodies.values()].filter(b=>b.node.id!=="owner").map(b=>b.group))
      if(layer==="belts") hidden.push(...belts.flatMap(b=>[b.mesh,b.sprites]))
      if(layer==="wind") hidden.push(wind.points)
      if(layer==="routes") hidden.push(...links.flatMap(l=>l.craft?[l.craft]:[]))
      if(layer==="all") hidden.push(...scene.children.filter(o=>!(o instanceof THREE.Light)))
      const prior=hidden.map(o=>o.visible)
      hidden.forEach(o=>o.visible=false)
      renderer.render(scene,camera)
      hidden.forEach((o,i)=>o.visible=prior[i])''',1)
p.write_text(s)

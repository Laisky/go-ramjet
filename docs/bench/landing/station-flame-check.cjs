const { chromium }=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
 const url=process.argv[2]||'http://127.0.0.1:18727/'
 const p=await browser.newPage({viewport:{width:1440,height:1000},colorScheme:'light',reducedMotion:'reduce'})
 const errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error'&&/WebGLProgram|Shader Error/.test(m.text()))errors.push(m.text())})
 await p.goto(url+'?landingDiagnostics=1');await p.locator('#infrastructure').scrollIntoViewIfNeeded()
 await p.getByRole('button',{name:'3D',exact:true}).click()
 const scene=p.locator('.landing-planet-scene');const station=scene.locator('[data-node=secrets]')
 await p.waitForFunction(()=>document.querySelector('[data-node=secrets]')?.dataset.screen)
 assert.equal(await station.getAttribute('data-world-style'),'International Space Station')
 await p.getByRole('group',{name:'Select infrastructure node'}).getByRole('button',{name:'1Password',exact:true}).click()
 await p.getByRole('button',{name:'Focus selected body'}).click()
 await p.waitForFunction(()=>document.querySelector('.landing-planet-scene').dataset.following==='secrets')
 await p.waitForTimeout(500)
 await scene.screenshot({path:'station-focus.png'})
 assert.equal(await scene.getAttribute('data-theme'),'dark')
 assert.equal(Number(await scene.getAttribute('data-scene-time')),0)
 // Exercise the actual imported shader in an isolated side-on framebuffer,
 // separate from the full scene where the rocket is a tiny moving object.
 const pixels=await p.evaluate(async()=>{
   const art=await import('/src/pages/landing/scene-art.ts')
   const THREE=await import('/node_modules/.vite/deps/three.js')
   const r=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true})
   r.setSize(512,512);r.setClearColor(0x161d29)
   const s=new THREE.Scene(),c=new THREE.OrthographicCamera(-.35,.35,.35,-.35,.01,10)
   c.position.set(0,0,2);c.lookAt(0,0,0)
   const craft=art.spacecraft();s.add(craft,new THREE.AmbientLight(0xffffff,2))
   r.render(s,c)
   const gl=r.getContext(),px=new Uint8Array(4)
   const sample=(y)=>{gl.readPixels(256,Math.round((y/.7+.5)*512),1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);return Array.from(px)}
   const result={nozzle:sample(-.14),cyan:sample(-.21),tip:sample(-.32)}
   r.dispose()
   return result
 })
 assert(pixels.nozzle[0]>160 && pixels.nozzle[1]>190 && pixels.nozzle[2]>210,JSON.stringify(pixels))
 assert(pixels.cyan[1]>100 && pixels.cyan[2]>pixels.cyan[0]+80,JSON.stringify(pixels))
 assert(pixels.tip[2]<pixels.cyan[2],JSON.stringify(pixels))
 assert.deepEqual(errors,[])
 await browser.close();console.log('PASS',JSON.stringify(pixels),'1Password ISS focus, fixed dark scene, reduced-motion freeze')
})().catch(e=>{console.error(e);process.exit(1)})

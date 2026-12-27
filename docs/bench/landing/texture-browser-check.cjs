const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const url=process.argv[2]||'http://127.0.0.1:18727/'
const expected=[2959733822,1193902504,1820797128,1360012833,1213488131,687285238,2368980261,1396575306,253296945,1204460823,3662775559,2924200697,3198754366,2615172657,2949492327,2755861374]
;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const results=[]
  for(const scenario of ['normal','slow','failed','normal-mobile','saved-data']){
    const mobile=scenario==='normal-mobile'
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},deviceScaleFactor:mobile?2:1,isMobile:mobile,hasTouch:mobile})
    let requests=0
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(({saved})=>{
      window.__textureReadback=[]
      const hash=data=>{let h=2166136261;for(const b of data)h=Math.imul(h^b,16777619);return h>>>0}
      const p=CanvasRenderingContext2D.prototype
      const originalDraw=p.drawImage,originalPut=p.putImageData
      p.drawImage=function(...args){const r=originalDraw.apply(this,args);if(this.canvas.width===256&&this.canvas.height===128&&args.length===9)window.__textureReadback.push({source:'atlas',hash:hash(this.getImageData(0,0,256,128).data)});return r}
      p.putImageData=function(...args){const r=originalPut.apply(this,args);if(this.canvas.width===256&&this.canvas.height===128)window.__textureReadback.push({source:'fallback',hash:hash(args[0].data)});return r}
      if(saved)Object.defineProperty(navigator,'connection',{value:{saveData:true}})
    },{saved:scenario==='saved-data'})
    await page.route('**/*world-texture-atlas*.webp',async route=>{
      requests++
      if(scenario==='slow'){await new Promise(r=>setTimeout(r,1500));try{await route.continue()}catch{return}}
      else if(scenario==='failed')await route.abort('failed')
      else await route.continue()
    })
    await page.goto(url)
    await page.locator('#infrastructure').scrollIntoViewIfNeeded()
    if(mobile)await page.getByRole('button',{name:'3D',exact:true}).click()
    await page.waitForFunction(()=>window.__textureReadback?.length>=16,{},{timeout:90000})
    const pixels=await page.evaluate(()=>window.__textureReadback.slice(0,16))
    assert.deepEqual(pixels.map(x=>x.hash),expected,scenario)
    const source=scenario.startsWith('normal')?'atlas':'fallback'
    assert(pixels.every(x=>x.source===source),scenario+JSON.stringify(pixels))
    assert.equal(requests,scenario==='saved-data'?0:1)
    assert.deepEqual(errors,[])
    await page.waitForFunction(()=>document.querySelector('.landing-planet-scene')?.dataset.sceneTime!==undefined)
    await page.getByRole('button',{name:'Pause orbital animation'}).click()
    await page.locator('.landing-planet-scene').screenshot({path:'texture-'+scenario+'.png'})
    results.push({scenario,requests,source,pixels:16,errors})
    console.log(JSON.stringify(results.at(-1)))
    await page.close()
  }
  await browser.close()
  fs.writeFileSync('texture-browser-acceptance.json',JSON.stringify(results,null,2))
})().catch(e=>{console.error(e);process.exit(1)})

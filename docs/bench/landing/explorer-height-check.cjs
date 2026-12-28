const { chromium }=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const assert=require('node:assert/strict')
;(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
 const url=process.argv[2]||'http://127.0.0.1:18727/'
 for(const mobile of [false,true]){
   const p=await b.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},isMobile:mobile,hasTouch:mobile,colorScheme:'dark',reducedMotion:'reduce'})
   await p.goto(url+'?landingDiagnostics=1');await p.locator('#infrastructure').scrollIntoViewIfNeeded({timeout:60000})
   const dims=()=>p.locator('.landing-map').evaluate(el=>[el.getBoundingClientRect().height,el.querySelector('.landing-map-grid').getBoundingClientRect().height,el.querySelector('.landing-visual').getBoundingClientRect().height,el.querySelector('.landing-detail').getBoundingClientRect().height])
   const roots=p.getByRole('group',{name:'Select infrastructure node'})
   for(const mode of ['2D','3D']){
     await p.getByRole('button',{name:mode,exact:true}).click()
     if(mode==='3D')await p.waitForFunction(()=>document.querySelector('.landing-planet-scene canvas'))
     const canvas=mode==='3D'?await p.locator('.landing-planet-scene canvas').elementHandle():null
     await roots.getByRole('button',{name:'Voyager 1',exact:true}).click()
     const short=await dims()
     await roots.getByRole('button',{name:'Hosted VPS',exact:true}).click()
     const long=await dims()
     assert.deepEqual(long,short,JSON.stringify({mobile,mode,short,long}))
     const details=p.locator('.landing-detail')
     assert(await details.evaluate(e=>e.scrollHeight>e.clientHeight))
     await details.evaluate(e=>e.scrollTop=e.scrollHeight)
     assert(await details.evaluate(e=>e.scrollTop>0))
     await roots.getByRole('button',{name:'Voyager 1',exact:true}).click()
     assert.equal(await details.evaluate(e=>e.scrollTop),0)
     await p.emulateMedia({colorScheme:'light'})
     await p.waitForFunction(()=>document.querySelector('.laisky-landing').classList.contains('landing-light'))
     assert.deepEqual(await dims(),short)
     await p.emulateMedia({colorScheme:'dark'})
     if(canvas)assert(await p.locator('.landing-planet-scene canvas').evaluate((e,old)=>e===old,canvas))
   }
   console.log('PASS fixed size, scrollable detail',mobile?'mobile':'desktop')
   await p.close()
 }
 await b.close()
})().catch(e=>{console.error(e);process.exit(1)})

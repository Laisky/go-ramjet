const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
    args: ['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  })
  const url = process.argv[2] || 'http://127.0.0.1:18727/'
  for (const theme of ['dark','light']) {
    const page = await browser.newPage({viewport:{width:1440,height:1000},colorScheme:theme,reducedMotion:'no-preference'})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error'&&/WebGLProgram|Shader Error/.test(m.text()))errors.push(m.text())})
    await page.goto(url+'?landingDiagnostics=1')
    await page.locator('#infrastructure').scrollIntoViewIfNeeded()
    const scene=page.locator('.landing-planet-scene')
    await page.waitForFunction(()=>document.querySelector('[data-node=web]')?.dataset.worldStyle==='Neutron Star')
    await page.getByRole('button',{name:'Pause orbital animation'}).click()
    await scene.screenshot({path:'neutron-'+theme+'-overview.png'})
    await page.getByRole('group',{name:'Select infrastructure node'}).getByRole('button',{name:'Public internet',exact:true}).click()
    assert(await page.getByText(/neutron star symbolizes/).isVisible())
    await page.getByRole('button',{name:'Focus selected body'}).click()
    await page.waitForFunction(()=>document.querySelector('.landing-planet-scene').dataset.following==='web')
    await scene.screenshot({path:'neutron-'+theme+'-close.png'})
    assert.deepEqual(errors,[])
    await page.close()
  }
  const mobile=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,reducedMotion:'reduce'})
  await mobile.goto(url)
  await mobile.locator('#infrastructure').scrollIntoViewIfNeeded()
  await mobile.getByRole('group',{name:'Select infrastructure node'}).getByRole('button',{name:'Public internet',exact:true}).click()
  assert(await mobile.getByText(/neutron star symbolizes/).isVisible())
  assert.equal(await mobile.locator('.landing-planet-scene canvas').count(),0)
  await mobile.getByRole('button',{name:'3D',exact:true}).click()
  await mobile.waitForFunction(()=>document.querySelector('[data-node=web]')?.dataset.worldStyle==='Neutron Star')
  assert.equal(Number(await mobile.locator('.landing-planet-scene').getAttribute('data-scene-time')),0)
  await browser.close()
  console.log('PASS: neutron star both themes, public selection/close focus, mobile 2D and forced reduced-motion 3D')
})().catch(e=>{console.error(e);process.exit(1)})

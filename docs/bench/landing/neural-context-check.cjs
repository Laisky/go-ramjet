const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const assert = require('node:assert/strict')
;(async () => {
  // Use a separately launched browser/profile with a real GPU. Do not reuse
  // the user's browsing session or force software WebGL.
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
    args: ['--disable-dev-shm-usage'],
  })
  const page = await browser.newPage({viewport:{width:1440,height:1000},colorScheme:'dark'})
  await page.goto(process.argv[2] || 'http://127.0.0.1:18727/')
  await page.waitForFunction(()=>document.querySelector('.neural-field')?.dataset.motion==='animated')
  await page.locator('.neural-gpu-field').waitFor()
  await page.evaluate(()=>{
    const gl=document.querySelector('.neural-gpu-field').getContext('webgl2')
    const lose=gl.getExtension('WEBGL_lose_context')
    if(!lose)throw new Error('No WEBGL_lose_context extension')
    lose.loseContext()
  })
  await page.locator('.neural-gpu-field').waitFor({state:'detached'})
  assert.equal(await page.locator('.neural-field').getAttribute('data-motion'),'animated')
  await page.getByRole('button',{name:'AI / Dev',exact:true}).click()
  assert(await page.getByText('Model APIs, development tools, and experiments.').isVisible())
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.waitForFunction(()=>document.querySelector('.neural-field')?.dataset.motion==='still')
  await browser.close()
  console.log('PASS: native GPU context loss restores interactive Canvas2D and reduced motion')
})().catch(e=>{console.error(e);process.exit(1)})

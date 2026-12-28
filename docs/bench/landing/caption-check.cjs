const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  for (const reducedMotion of ['reduce', 'no-preference']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark', reducedMotion })
    page.setDefaultTimeout(60000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(process.argv[2] || 'http://127.0.0.1:18727/')
    await page.locator('#infrastructure').scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: '3D', exact: true }).click()
    const scene = page.locator('.landing-planet-scene')
    await scene.locator('.planet-label').first().waitFor({ state: 'attached' })
    await scene.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    if (reducedMotion !== 'reduce') await page.getByRole('button', { name: 'Pause orbital animation' }).click()

    // Moving a caption must take effect at once and never start a CSS transition.
    const moved = await scene.evaluate((element) => {
      const caption = [...element.querySelectorAll('.planet-label')].find((e) => e.style.display !== 'none')
      const before = caption.style.transform
      caption.getBoundingClientRect()
      caption.style.transform = 'translate(7px, 9px)'
      const x = caption.getBoundingClientRect().x - element.getBoundingClientRect().x
      const transitions = caption.getAnimations().length
      caption.style.transform = before
      return { x, transitions }
    })
    assert.equal(moved.transitions, 0)
    assert(Math.abs(moved.x - 7) < 1, 'caption moved to ' + moved.x)

    // Hovering a moon reveals its caption, inside the canvas and next to the pointer.
    const box = await scene.boundingBox()
    const hidden = scene.locator('.planet-label.moon', { hasText: 'Observability' })
    if (reducedMotion === 'reduce') {
      assert.equal(await hidden.isVisible(), false)
      await page.mouse.move(box.x + 530, box.y + 247, { steps: 3 })
      await hidden.waitFor()
      const caption = await hidden.boundingBox()
      assert(Math.abs(caption.x + caption.width / 2 - box.x - 530) < 40)
    }

    // Dragging orbits the camera, and captions follow.
    const planet = scene.locator('.planet-label.planet', { hasText: 'Hosted VPS' })
    const start = await planet.boundingBox()
    await page.mouse.move(box.x + 20, box.y + 20)
    await page.mouse.down()
    await page.mouse.move(box.x + 220, box.y + 70, { steps: 6 })
    await page.mouse.up()
    await page.waitForFunction(
      ([x]) => {
        const caption = [...document.querySelectorAll('.planet-label')].find((e) => e.textContent === 'Hosted VPS')
        return Math.abs(caption.getBoundingClientRect().x - x) > 40
      },
      [start.x],
    )
    assert.deepEqual(errors, [])
    await page.close()
  }
  await browser.close()
  console.log('PASS: captions move without transitions, moon hover caption, captions follow the camera')
})().catch((error) => {
  console.error(error)
  process.exit(1)
})

// Fonts and off-main-thread image decoding can finish after network idle.
// Wait for visible content without forcing offscreen lazy requests.
export async function settle(page) {
  await page.waitForLoadState('networkidle')
  await page.evaluate(async () => {
    await document.fonts.ready
    const visible = Array.from(document.images).filter((img) => {
      const box = img.getBoundingClientRect()
      return box.width && box.height && box.top < innerHeight && box.bottom > 0
    })
    await Promise.all(visible.map((img) => img.decode()))
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
}

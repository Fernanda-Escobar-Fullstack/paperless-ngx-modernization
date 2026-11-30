import type { Page } from '@playwright/test'

export async function syntheticScannedPng(page: Page, reference: string): Promise<Buffer> {
  const dataUrl = await page.evaluate((text) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1800
    canvas.height = 800
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D context is unavailable.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#111'
    context.font = 'bold 72px Arial'
    context.textBaseline = 'middle'
    context.fillText('CODEFORCE E2E OCR DOCUMENT', 100, 230)
    context.fillText(text, 100, 420)
    context.font = '48px Arial'
    context.fillText('Synthetic file created for end-to-end validation.', 100, 600)
    return canvas.toDataURL('image/png')
  }, reference)
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
}

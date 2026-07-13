import sharp from 'sharp'

const sizes = [16, 32, 48, 64, 128, 256]

export async function generateExtremoIcon(): Promise<void> {
  const inputPath = 'src/renderer/public/extremo.png'
  const outputPath = 'build/extremo.ico'

  try {
    const images = []

    for (const size of sizes) {
      const { data, info } = await sharp(inputPath)
        .resize(size, size)
        .toBuffer({ resolveWithObject: true })
      images.push({ data, info })
    }

    await sharp(
      images.map(({ data }) => ({
        raw: { width: data.length / 4, height: data.length / 4, channels: 4, pixels: data },
        duration: -1
      }))
    )
      .composite(images.map(({ data, info }) => ({
        input: { raw: { width: info.width, height: info.height, channels: 4, pixels: data } },
        inputHat: false,
        input: { raw: { width: info.width, height: info.height, channels: 4, pixels: data } }
      })))
      .toFile(outputPath)

    console.log('[IconGenerator] Generated ico at', outputPath)
  } catch (error) {
    console.error('[IconGenerator] Failed to generate ico:', error)
    throw error
  }
}

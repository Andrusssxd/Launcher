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

    const icoBuffer = Buffer.alloc(6 + images.reduce((sum, { info }) => sum + 16 + info.width * info.height * 4, 0))
    icoBuffer.writeUInt16LE(0, 0)
    icoBuffer.writeUInt16LE(1, 2)
    icoBuffer.writeUInt16LE(images.length, 4)

    let dataOffset = 6 + 4 * images.length

    for (let i = 0; i < images.length; i++) {
      const { data, info } = images[i]

      icoBuffer.writeUInt8(info.width, dataOffset)
      icoBuffer.writeUInt8(info.height, dataOffset + 1)
      icoBuffer.writeUInt8(0, dataOffset + 2)
      icoBuffer.writeUInt8(0, dataOffset + 3)
      icoBuffer.writeUInt8(images.length > 1 ? 1 : 0, dataOffset + 4)
      icoBuffer.writeUInt8(0, dataOffset + 5)
      icoBuffer.writeUInt16LE(info.width, dataOffset + 6)
      icoBuffer.writeUInt16LE(info.height, dataOffset + 8)
      icoBuffer.writeUInt32LE(data.length, dataOffset + 10)
      icoBuffer.writeUInt32LE(info.width * info.height * 4, dataOffset + 14)

      icoBuffer.set(data, dataOffset + 18)

      dataOffset += 18 + data.length
    }

    await sharp(Buffer.from(icoBuffer)).toFile(outputPath)

    console.log('[IconGenerator] Generated ico at', outputPath)
  } catch (error) {
    console.error('[IconGenerator] Failed to generate ico:', error)
    throw error
  }
}

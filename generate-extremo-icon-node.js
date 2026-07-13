const fs = require('fs')
const path = require('path')
const sharp = require('sharp')

const sizes = [16, 32, 48, 64, 128, 256]

async function generateExtremoIcon() {
  const inputPath = path.join(process.cwd(), 'src/renderer/public/extremo.png')
  const outputPath = path.join(process.cwd(), 'build/extremo.ico')

  try {
    const images = []
    for (const size of sizes) {
      const { data, info } = await sharp(inputPath)
        .resize(size, size)
        .toBuffer({ resolveWithObject: true })
      images.push({ data, info })
    }

    const entries = []
    for (let i = 0; i < images.length; i++) {
      const { data, info } = images[i]
      const buffer = Buffer.alloc(40 + data.length)

      buffer.writeUInt8(0, 0)
      buffer.writeUInt8(0, 1)
      buffer.writeUInt8(info.width, 2)
      buffer.writeUInt8(Math.floor(info.height / 2), 3)
      buffer.writeUInt16LE(1, 4)
      buffer.writeUInt16LE(1, 6)
      buffer.writeUInt8(images.length > 1 ? 1 : 0, 8)
      buffer.writeUInt8(32, 9)
      buffer.writeUInt16LE(info.width, 10)
      buffer.writeUInt16LE(info.height / 2, 12)
      buffer.writeUInt32LE(32, 14)
      buffer.writeUInt32LE(data.length, 18)
      buffer.set(data, 22)

      entries.push(buffer)
    }

    const header = Buffer.alloc(6)
    header.writeUInt16LE(0, 0)
    header.writeUInt16LE(images.length > 1 ? 1 : 0, 2)
    header.writeUInt16LE(images.length, 4)

    const concatenated = Buffer.concat([header, ...entries])

    await sharp(concatenated).toFile(outputPath)

    console.log('[IconGenerator] Generated ico at', outputPath)
    return true
  } catch (error) {
    console.error('[IconGenerator] Failed to generate ico:', error)
    throw error
  }
}

if (require.main === module) {
  generateExtremoIcon()
    .then(() => console.log('[IconGenerator] Success'))
    .catch(err => {
      console.error('[IconGenerator] Error:', err)
      process.exit(1)
    })
}

module.exports = generateExtremoIcon

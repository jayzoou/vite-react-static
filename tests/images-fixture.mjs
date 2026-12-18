import { crc32, deflateSync } from 'node:zlib'

// Valid deterministic RGB pixels, with controllable file size and no image library.
export function png(width = 260, height = 160, seed = 1) {
  const chunk = (type, data) => {
    const result = Buffer.alloc(12 + data.length)
    result.writeUInt32BE(data.length)
    result.write(type, 4)
    data.copy(result, 8)
    result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4)
    return result
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8)
  const stride = width * 3 + 1
  const pixels = Buffer.alloc(height * stride, seed)
  for (let y = 0; y < height; y++) pixels[y * stride] = 0
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 0 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export const photos = {
  'hero.png': png(),
  'product.png': png(280, 175, 2),
  'card.png': png(300, 180, 3),
  'images.ts': `export {default as hero} from './hero.png'
  import product from './product.png'
  export {product}
  export {default as card} from './card.png'`,
  'App.tsx': `import {hero, product as image, card} from './images'
    import {useState} from 'react'
    export default function App(){
      const [count,set] = useState(0)
      return <>
        <section><h1>Landing</h1><img alt="Hero" src={hero}/><button onClick={()=>set(count+1)}>{count}</button></section>
        <section style={{minHeight:5000}}>Copy</section>
        <section><img alt="Product" src={image}/></section>
        <section><img alt="Card" src={card} width={150} height={90}/></section>
      </>
    }`,
}

// Textured, partially transparent data keeps several distinct widths useful.
export async function art(seed = 0) {
  const { default: sharp } = await import('sharp')
  const width = 840,
    height = 525,
    channels = 4
  const data = Buffer.alloc(width * height * channels)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (x + y * width) * channels
      data[i] = (x + y + seed) % 256
      data[i + 1] = (x * 3 + y * 2) % 256
      data[i + 2] = ((x >> 3) ^ (y >> 3)) % 256
      data[i + 3] = (x + y) % 256
    }
  return sharp(data, { raw: { width, height, channels } }).png({ compressionLevel: 0 }).toBuffer()
}

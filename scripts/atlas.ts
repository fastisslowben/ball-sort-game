import { execFileSync } from 'node:child_process'
import { palette } from '../src/layout'
const convert = (name: string, options: string, key: string, ext = 'png') =>
  execFileSync('magick', [
    'artwork/' + name + '.png',
    ...options.split(' '),
    '-strip',
    'src/art/' + key + '.' + ext,
  ])
convert('sky', '-resize 1080x1920! -quality 90', 'bg0', 'webp')
convert('logo', '-resize 820x820 -quality 96', 'logo', 'webp')
for (let i = 0; i < 5; i++)
  convert(
    'backdrops',
    '-crop 410x748+' + (i * 420 + 6) + '+0 +repage -resize 1080x1920! -quality 88',
    'bg' + (i + 1),
    'webp',
  )
function split(file: string, names: string, cols: number) {
  const out = names.split(' ')
  const w = Math.floor(1254 / cols)
  out.forEach((key, i) => {
    const y = [0, 310, 612, 928, 1254]
    const row = Math.floor(i / cols)
    const crop =
      file === 'icons'
        ? '311x309+' + (i % 4) * 313 + '+' + [0, 318, 625, 928][row]
        : w + 'x' + (y[row + 1] - y[row]) + '+' + w * (i % cols) + '+' + y[row]
    const size = file === 'icons' ? 128 : 256
    convert(file, '-crop ' + crop + ' +repage -fuzz 8% -trim +repage -resize ' + size + 'x' + size, key)
  })
}
split(
  'icons',
  'undo shuffle add skip settings restart coin crown star ad shop home calendar wheel gift trophy',
  4,
)
split('props', 'marble question ice magnet cookie stopper candle vine curtain chest hand sparkle', 3)
;[49, 354, 645, 963].forEach((x, i) =>
  convert(
    'glass',
    '-crop ' + [248, 248, 269, 245][i] + 'x1130+' + x + '+64 +repage -resize 256x968!',
    'tube' + i,
  ),
)
;['green', 'purple', 'gold', 'orange'].forEach((key, i) =>
  convert(
    'buttons',
    '-crop 1148x280+18+' + [71, 393, 706, 1011][i] + ' +repage -resize 572x140! -quality 95',
    key,
    'webp',
  ),
)
// Remap the generated marble's reflected light to the numbered colour table.
const texture = execFileSync('magick', ['src/art/marble.png', '-resize', '128x128!', '-depth', '8', 'rgba:-'])
function rgb(hex: string) {
  return hex
    .slice(1)
    .match(/../g)!
    .map((n) => parseInt(n, 16))
}
palette.forEach(({ color, highlight, rim }, id) => {
  if (!id) return
  const raw = Buffer.from(texture)
  const base = rgb(color),
    shine = rgb(highlight),
    env = rgb(rim)
  for (let i = 0; i < raw.length; i += 4) {
    const [r, g, b] = texture.subarray(i, i + 3)
    const y = Math.floor(i / 512),
      amp = Math.min(1, Math.max(0, (g - 35) / 110))
    const spec = Math.min(1, r / 210)
    for (let k = 0; k < 3; k++) {
      const light = (y > 70 ? env : shine)[k]
      const shade = base[k] * Math.min(1, b / 205)
      raw[i + k] = Math.round((shade * (1 - amp) + light * amp) * (1 - spec) + spec * 255)
    }
  }
  execFileSync(
    'magick',
    ['-size', '128x128', '-depth', '8', 'rgba:-', '-strip', 'src/art/ball' + id + '.png'],
    { input: raw },
  )
})

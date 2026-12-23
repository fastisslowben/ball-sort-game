import type { Skins } from './contracts'

export const defaultSkins: Skins = {
  tube: 'TUBE_DEFAULT_V3',
  ball: 'BALL_1',
  theme: 'THEME_DEFAULT_V3',
  effect: 'EFFECT_stopper',
}

type Category = keyof Skins
export interface Skin {
  id: string
  name: string
  category: Category
  index: number
  level: number
  ad?: boolean
  coins?: number
  wheel?: boolean
}

const tubeNames = [
  'Crystal',
  'Frost',
  'Flask',
  'Prism',
  'Cobalt',
  'Snowfall',
  'Sapphire',
  'Cove',
  'Citrus',
  'Solar',
  'Limon',
  'Sunbeam',
  'Berry',
  'Velvet',
  'Ruby',
  'Petal',
]
const ballNames = [
  'Jelly',
  'Pearl',
  'Dew',
  'Opal',
  'Fizz',
  'Cocoa',
  'Silk',
  'Onyx',
  'Arcade',
  'Sorbet',
  'Mist',
  'Bloom',
  'Glass',
  'Dusk',
  'Gem',
  'Neon',
  'Cider',
  'Moonlit',
  'Comet',
  'Quartz',
]
const skyNames = [
  'Midnight',
  'Graphite',
  'Mint',
  'Twilight',
  'Amber',
  'Aurora',
  'Merlot',
  'Slate',
  'Honey',
  'Harbor',
  'Rose',
  'Iris',
  'Lagoon',
  'Dune',
  'Lemon',
  'Marine',
  'Apple',
  'Dahlia',
  'Plum',
  'Ash',
  'Lilac',
  'Bay',
  'Peach',
  'Cosmos',
  'Fern',
  'Walnut',
  'Blush',
  'Wisteria',
  'Mango',
  'Tropic',
  'Ocean',
  'Steel',
  'Pistachio',
  'Cobalt',
  'Papaya',
  'Nebula',
  'Orchid',
]

function variants(category: Category, names: string[], create: (i: number) => Partial<Skin>): Skin[] {
  return names.map((name, index) => ({
    name,
    index,
    category,
    level: 1,
    id: category.toUpperCase() + '_' + index,
    ...create(index),
  }))
}

const tubes = variants('tube', tubeNames, (i) => {
  if (i === 0) return { id: defaultSkins.tube }
  if (i === 1) return {}
  if (i === 2) return { level: 9 }
  if (i === 11 || i === 12) return { coins: 600 }
  if (i === 15) return { ad: true }
  return { level: [28, 50, 72, 94, 116, 140, 170, 207, 247, 287][i > 12 ? i - 5 : i - 3], ad: true }
})
const balls = variants('ball', ballNames, (i) => {
  if (i === 0) return { id: defaultSkins.ball }
  if (i === 1) return { id: 'BALL_1_1' }
  if (i === 15) return {}
  if (i === 8 || i === 13 || i === 14) return { coins: i === 8 ? 3000 : i === 13 ? 600 : 800 }
  if (i >= 18) return { wheel: true }
  return {
    level: [140, 210, 290, 380, 480, 590, 0, 720, 860, 1010, 1180, 0, 0, 0, 1550, 2000][i - 2],
    ad: true,
  }
})
const skies = variants('theme', skyNames, (i) => {
  if (i === 0) return { id: defaultSkins.theme }
  if (i === 1) return {}
  if (i === 2 || i === 19) return { level: i === 2 ? 4 : 20 }
  if ([3, 20, 24, 25, 30, 33, 36].includes(i)) return { coins: i === 36 ? 5000 : 1000 }
  if (i < 8) return { ad: true }
  return { level: 42 + (i - 8) * 54, ad: true }
})
const effects = variants(
  'effect',
  ['Cork', 'Starlight', 'Candle'],
  (i) =>
    [
      { id: defaultSkins.effect },
      { id: 'EFFECT_none' },
      { id: 'EFFECT_candle', level: 9, coins: 600, ad: true },
    ][i],
)

export const catalog = { tube: tubes, ball: balls, theme: skies, effect: effects }
const lookup = new Map(
  Object.values(catalog)
    .flat()
    .map((item) => [item.id, item]),
)
export function skin(id: string, category: Category): Skin {
  const item = lookup.get(id)
  return item?.category === category ? item : catalog[category][0]
}

type Wallet = { level: number; coins: number; owned: string[] }
type Unlock = 'equipped' | 'equip' | 'level' | 'coin' | 'ad' | 'wheel' | 'choice'

export function access(wallet: Wallet, skins: Skins, item: Skin): Unlock {
  if (skins[item.category] === item.id) return 'equipped'
  if (wallet.owned.includes(item.id)) return 'equip'
  if (item.wheel) return 'wheel'
  // Candle can be earned at level 9, or acquired early with either currency.
  if (item.ad && item.coins) return wallet.level >= item.level ? 'equip' : 'choice'
  if (wallet.level < item.level) return 'level'
  if (item.coins) return 'coin'
  return item.ad ? 'ad' : 'equip'
}

export function equip(wallet: Wallet, skins: Skins, item: Skin, method: 'equip' | 'coin' | 'ad'): boolean {
  const state = access(wallet, skins, item)
  if (state !== method && !(state === 'choice' && method !== 'equip')) return false
  if (method === 'coin') {
    if (!item.coins || wallet.coins < item.coins) return false
    wallet.coins -= item.coins
  }
  if (!wallet.owned.includes(item.id)) wallet.owned.push(item.id)
  skins[item.category] = item.id
  return true
}

// Six generated scenes. Additional looks recolor the same art at runtime.
const recipes = [
  ['#130F3A', '#110E37', '#0E0C33', '#6F7FA2'],
  ['#363636', '#363636', '#363636', '#919191'],
  ['#57C9A3', '#8FE7C3', '#1A5047', '#1D4B43'],
  ['#28599E', '#164487', '#0D2142', '#82B4E8'],
  ['#D75922', '#DA6A2F', '#7C2F26', '#FFE0C2'],
  ['#14132E', '#5D52A1', '#2D275B', '#A69EE8'],
]
const rotations = [
  [0, 0, 0, 0, 0, 0],
  [95, 165, -110, -30, -30, 30],
  [-72, 15, -75, 20, 80, 75],
  [58, 220, 125, -50, 12, -35],
  [-110, -30, 187, 48, 25, -105],
  [-32, 140, -40, 12, -10, 115],
  [36],
]
const tubeGrades = [
  'none',
  'hue-rotate(48deg) saturate(1.65)',
  'sepia(.72) saturate(2.4)',
  'hue-rotate(113deg) saturate(1.8)',
]
const ballGrades = [
  'none',
  'brightness(1.15) saturate(.72)',
  'brightness(1.23) saturate(1.3)',
  'saturate(.78) contrast(1.18)',
  'contrast(1.27) brightness(1.1)',
  'sepia(.32) saturate(1.24)',
  'contrast(.89) brightness(1.12)',
  'contrast(1.35) brightness(.83)',
  'saturate(1.8) contrast(1.1)',
  'brightness(1.28) contrast(.88)',
  'saturate(.72) brightness(1.25)',
  'brightness(1.14) saturate(1.7)',
  'contrast(.86) saturate(1.6)',
  'brightness(.83) saturate(.85)',
  'contrast(1.24) saturate(1.5)',
  'brightness(1.22) contrast(1.36)',
  'sepia(.25) contrast(1.16)',
  'brightness(1.12) saturate(.85)',
  'saturate(1.9) contrast(1.3) brightness(1.15)',
  'contrast(.81) brightness(1.14)',
]
export function styleFor(s: Skins) {
  const sky = skin(s.theme, 'theme').index
  const bg = sky % 6
  const angle = rotations[Math.floor(sky / 6)][bg]
  const light = bg === 2
  const tubeIndex = skin(s.tube, 'tube').index
  const ball = skin(s.ball, 'ball').index
  const [top, center, bottom, wall] = recipes[bg]
  const shade = light ? 'rgba(255,255,255,0.22)' : bg === 4 ? 'rgba(38,14,10,0.42)' : 'transparent'
  return {
    bg,
    light,
    top,
    center,
    bottom,
    wall,
    shade,
    hud: light ? '#191E2D' : '#FFFFFF',
    filter:
      angle === 0 ? 'none' : (bg === 1 ? 'sepia(.8) saturate(1.65) ' : '') + 'hue-rotate(' + angle + 'deg)',
    tube: tubeIndex % 4,
    tubeFilter: tubeGrades[Math.floor(tubeIndex / 4)],
    ball,
    ballFilter: ballGrades[ball],
  }
}

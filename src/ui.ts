import { img } from './art'
import { styleFor } from './skins'
import type { Save } from './systems'
import type { Run } from './run'
import { canSkip } from './growth'
import { eligible } from './core/shuffle'

export const $ = (q: string) => document.querySelector<HTMLElement>(q)!
export const main = $('main'),
  scrim = $('#scrim'),
  adLayer = $('#ad')
export const icon = (key: string) => '<img alt="" data-image="' + key + '">'
export const button = (act: string, label: string, cl = '') =>
  '<button data-act="' + act + '" class="' + cl + '">' + label + '</button>'
const imageButton = (act: string, label: string, key = act) =>
  '<button data-act="' +
  act +
  '" class="plain ' +
  act +
  '" aria-label="' +
  label +
  '">' +
  icon(key) +
  '</button>'
export function mount(node: HTMLElement, html: string) {
  node.innerHTML = html
  for (const el of node.querySelectorAll<HTMLImageElement>('img[data-image]')) el.src = img(el.dataset.image!)
}
const notices = Array.from({ length: 4 }, () => document.createElement('div'))
export function toast(text: string) {
  const node = notices.shift()!
  notices.push(node)
  node.remove()
  node.textContent = text
  node.onanimationend = () => node.remove()
  $('#notices').replaceChildren(node)
}
export function backdrop(s: Save) {
  const spec = styleFor(s.skins)
  const root = document.documentElement
  const sky = $('#sky') as HTMLImageElement
  if (sky.dataset.name !== s.skins.theme) {
    sky.src = img('bg' + spec.bg)
    sky.dataset.name = s.skins.theme
    sky.style.filter = spec.filter
    root.classList.toggle('light', spec.light)
    root.style.setProperty('--ink', spec.hud)
    root.style.setProperty('--protect', spec.shade)
    root.style.background = spec.center
  }
}
export const modifiers = [
  ['Mystery', 'question', 'Lift a marble to reveal the one below.'],
  ['Ivy', 'vine', 'Finish a tube to untie one vine.'],
  ['Veil', 'curtain', 'Finish a tube to raise the curtain.'],
  ['Frost', 'ice', 'Each move melts one layer of ice.'],
  ['Fortune', 'cookie', 'Fill the marked colour for a fortune.'],
  ['Limit', 'vine', 'Each export costs a leaf. Seal another tube to open a closed exit.'],
  ['Magnet', 'magnet', 'Move the magnet to pull in matching marbles from open tubes.'],
]
export function welcome(s: Save) {
  const { g } = s,
    active = g.level >= 10
  const quick = (act: string, key: string, label: string) => button(act, icon(key) + label, 'plain')
  const nav =
    (active ? quick('dayRank', 'trophy', 'Daily cup') + quick('checkin', 'gift', 'Check-in') : '') +
    (g.level >= 9 ? quick('wheel', 'wheel', 'Spin') : '') +
    (active ? quick('weekRank', 'crown', 'League') : '')
  main.className = 'home-screen'
  mount(
    main,
    '<header>' +
      imageButton('shop', 'Boutique') +
      (active ? imageButton('streak', 'Win streak', 'chest') : '') +
      '<span class="purse">' +
      icon('coin') +
      g.coins +
      '</span>' +
      imageButton('settings', 'Settings') +
      '</header>' +
      '<div class="home"><div class="hero">' +
      icon('logo') +
      '<img alt="" data-image="sparkle" class="glint"><img alt="" data-image="sparkle" class="glint right"></div>' +
      (nav ? '<nav>' + nav + '</nav>' : '') +
      '<div class="actions">' +
      button('play', '▶  Level ' + g.level, 'green pill') +
      (g.level >= 15 ? button('daily', icon('calendar') + ' Daily puzzle', 'pill daily') : '') +
      '</div></div>',
  )
}
export function canExtend(r: Run) {
  return !!r.board.tubes.at(-1)?.partial || r.added < 2
}
export function hud(s: Save, stars: number, selecting: boolean) {
  const r = s.run!,
    { level, day } = r.request
  const tutorial = level === 1 && !day && !r.board.flags && !r.turns.length
  function tool(act: string, label: string, n: number, off = false) {
    const count = n > 99 ? '99+' : String(n)
    return (
      '<button aria-label="' +
      label +
      '" data-act="' +
      act +
      '" class="' +
      (off ? 'dim' : '') +
      '">' +
      icon(act) +
      '<b class="' +
      (n === 0 && !off ? 'ad' : count.length > 1 ? 'long' : '') +
      '">' +
      (n || off ? count : 'AD') +
      '</b></button>'
    )
  }
  let note = modifiers
    .filter((_, i) => r.board.flags & (1 << i))
    .map((m) => m[0])
    .slice(0, 2)
    .join(' · ')
  if (!note && r.board.tubes[0].capacity > 4) note = 'Tall tubes'
  if (!note && r.board.tubes.length >= 13) note = 'Expert'
  main.className = 'play'
  mount(
    main,
    '<header>' +
      imageButton('restart', 'Restart') +
      (canSkip(s.g) && !day && level > 1 ? imageButton('skip', 'Skip with ad') : '') +
      '<button data-act="rules" class="plain title' +
      (level > 9999 ? ' compact' : '') +
      '">' +
      (day ? day.slice(5) : 'LEVEL ' + level) +
      '<small>' +
      (selecting ? 'Pick a tube' : note) +
      '</small></button>' +
      '<span id="stars">' +
      icon('star') +
      '<span>' +
      stars +
      '</span></span>' +
      imageButton('settings', 'Settings') +
      '</header>' +
      (tutorial ? '<div id="instruction"><span>Tap the single marble</span></div>' : '') +
      '<div id="tip" hidden></div><nav id="tools">' +
      (selecting
        ? button('cancelShuffle', 'Cancel', 'orange')
        : tool('undo', 'Undo', r.undo + s.g.bonusUndo, !r.turns.length) +
          tool('shuffle', 'Shuffle', s.g.shuffles, !r.board.tubes.some(eligible)) +
          tool(
            'add',
            'Add tube',
            r.board.tubes.at(-1)?.partial
              ? r.board.tubes[0].capacity - r.board.tubes.at(-1)!.capacity
              : s.g.tubes,
            !canExtend(r),
          )) +
      '</nav>',
  )
}
export function banner(s: Save) {
  $('#banner').hidden = !adLayer.hidden || s.ads.removed || s.g.wins < 1 || !!s.run?.result
}
export function safeBounds(r: Run) {
  const root = document.documentElement
  const tight = r.board.tubes[0].capacity >= 8 && innerHeight < 680
  root.style.setProperty(
    '--bottom',
    tight
      ? 'calc(58px + env(safe-area-inset-bottom))'
      : 'max(calc(var(--u)*240),calc(58px + env(safe-area-inset-bottom)))',
  )
  const star = $('#stars').getBoundingClientRect()
  const tool = $('#tools').getBoundingClientRect()
  return {
    top: $('header').getBoundingClientRect().bottom + (tight ? 0 : 12),
    bottom: tool.top - ($('#tip').hidden ? 10 : 58),
    starX: star.left + star.width / 2,
    starY: star.top + star.height / 2,
  }
}

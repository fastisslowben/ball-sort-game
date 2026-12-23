import type { Skins } from './contracts'
import {
  type Growth,
  localDay,
  leaderboard,
  canRestore,
  restore,
  resetCheck,
  monthProgress,
  WHEEL,
  spinCount,
  spin,
} from './growth'
import { access, catalog, equip, type Skin, styleFor } from './skins'
import { img } from './art'
import './meta.css'

export interface MetaContext {
  g: Growth
  skins: Skins
  now: () => number
  save: () => void
  ad: (onGrant: () => void) => void
  close: () => void
  toast: (text: string) => void
  dialog: (title: string, html: string, action: (action: string) => void) => void
  resume?: string
  daily: (day: string) => void
  sound: (name: string) => void
}

type Press = (action: string) => void
type Slot = keyof Skins
const slots: Record<Slot, string> = { tube: 'Tubes', ball: 'Balls', theme: 'Skies', effect: 'Seals' }
const icon = (name: string, filter = 'none') =>
  '<img alt="" data-art="' + name + '" style="filter:' + filter + '">'
const button = (action: string, caption: string, cls = '', extra = '') =>
  '<button class="' + cls + '" data-act="' + action + '" ' + extra + '>' + caption + '</button>'
const times = (n: number, fn: (i: number) => string) => Array.from({ length: n }, (_, i) => fn(i)).join('')
const tag = (label: string) => '<span class="l-tag">' + label + '</span>'
const textOnly = (label: string) =>
  label.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
function panel(ctx: MetaContext, title: string, html: string, press: Press) {
  ctx.dialog(title, '<div class="l-panel">' + html + '</div>', press)
  // Set artist textures on the DOM nodes after parsing, avoiding base64 duplication in innerHTML.
  document.querySelectorAll<HTMLImageElement>('.l-panel img[data-art]').forEach((el) => {
    el.src = img(el.dataset.art!)
  })
}

export function openMeta(name: string, ctx: MetaContext): void {
  switch (name) {
    case 'shop':
      return shop(ctx)
    case 'daily':
      return calendar(ctx)
    case 'streak':
      return chest(ctx, false)
    case 'checkin':
      return chest(ctx, true)
    case 'wheel':
      return wheel(ctx)
    case 'dayRank':
    case 'weekRank':
      return ranks(ctx, name === 'weekRank')
  }
}

function preview(s: Skins, item: Skin) {
  const style = styleFor({ ...s, [item.category]: item.id })
  let art: string
  switch (item.category) {
    case 'tube':
      art = icon('tube' + style.tube, style.tubeFilter)
      break
    case 'ball':
      art = [2, 1, 8].map((n) => icon('ball' + n, style.ballFilter)).join('')
      break
    case 'theme':
      art = icon('bg' + style.bg, style.filter)
      break
    case 'effect':
      art = icon(item.index === 0 ? 'stopper' : item.index === 1 ? 'star' : 'candle')
      break
  }
  return '<span class="l-look ' + item.category + '">' + art + '</span>'
}
function shop(ctx: MetaContext, slot: Slot = 'tube', scroll = 0) {
  const { g, skins } = ctx
  const tabs = Object.entries(slots)
    .map(([key, label]) => button(key, label, key === slot ? 'gold' : ''))
    .join('')
  const cards = catalog[slot].map((item) => {
    const state = access(g, skins, item)
    const action = {
      equip: 'Use',
      equipped: 'In use',
      coin: icon('coin') + item.coins,
      level: 'Lv ' + item.level,
      wheel: 'Wheel',
      choice: 'Get',
      ad: tag('AD') + ' Get',
    }[state]
    return button(
      'pick' + item.index,
      preview(skins, item) + '<strong>' + item.name + '</strong><span>' + action + '</span>',
      'l-card ' + state,
      'data-id="' + item.id + '" aria-pressed="' + (state === 'equipped') + '"',
    )
  })
  const content =
    '<div class="l-info"><span>' +
    icon('shop') +
    ' ' +
    cards.length +
    ' ' +
    slots[slot] +
    '</span><b>' +
    icon('coin') +
    g.coins +
    '</b></div>' +
    '<div class="l-tabs">' +
    tabs +
    '</div><div class="l-grid">' +
    cards.join('') +
    '</div>'
  panel(ctx, 'Moon Boutique', content, (action) => {
    if (Object.hasOwn(slots, action)) return shop(ctx, action as Slot)
    const item = catalog[slot].find((item) => action === 'pick' + item.index)
    if (!item) return
    const position = document.querySelector('.l-grid')?.scrollTop ?? 0
    const state = access(g, skins, item)
    const goBack = () => shop(ctx, slot, position)
    const apply = (method: 'equip' | 'coin' | 'ad') => {
      if (!equip(g, skins, item, method)) return ctx.toast('Collect more coins to unlock this look.')
      ctx.save()
      ctx.sound(method === 'equip' ? 'pipe_clk' : 'collect_coin')
      goBack()
      ctx.toast(item.name + ' equipped')
    }
    if (state === 'level')
      return ctx.toast('Reach level ' + item.level + (item.ad ? ' to unlock with an ad.' : ' to unlock.'))
    if (state === 'equipped') return ctx.toast('Already in use')
    if (state === 'equip') return apply('equip')
    if (state === 'wheel') return ctx.toast('A rare prize from Lucky Orbit at level 9.')
    if (state === 'ad') return ctx.ad(() => apply('ad'))
    panel(
      ctx,
      item.name,
      '<div class="l-large">' +
        preview(skins, item) +
        '</div>' +
        '<div class="l-info"><span>Your balance</span><b>' +
        icon('coin') +
        g.coins +
        '</b></div>' +
        (state === 'choice'
          ? '<div>Free at level ' + item.level + '</div>' + button('ad', tag('AD') + ' Unlock')
          : '') +
        button('buy', 'Buy for ' + icon('coin') + item.coins, 'gold') +
        button('back', 'Back to shop'),
      (action) => {
        if (action === 'ad' && state === 'choice') ctx.ad(() => apply('ad'))
        if (action === 'buy') apply('coin')
        if (action === 'back') goBack()
      },
    )
  })
  const grid = document.querySelector('.l-grid')
  if (grid) grid.scrollTop = scroll
}

function calendar(ctx: MetaContext, selected = localDay(ctx.now())) {
  const today = localDay(ctx.now())
  const [y, m, day] = selected.split('-').map(Number)
  const first = new Date(y, m - 1, 1)
  const last = new Date(y, m, 0).getDate()
  const month = selected.slice(0, 7)
  const monthLabel = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  const { count, goals } = monthProgress(ctx.g, month)
  const earliest = new Date(ctx.now())
  earliest.setDate(earliest.getDate() - 839)
  const start = localDay(earliest.getTime())
  const nav =
    button('prev', '‹', '', 'aria-label="Previous month" ' + (start.slice(0, 7) >= month ? 'disabled' : '')) +
    '<b>' +
    monthLabel +
    '</b>' +
    button('next', '›', '', 'aria-label="Next month" ' + (month === today.slice(0, 7) ? 'disabled' : ''))
  const days = times(last, (i) => {
    const date = month + '-' + String(i + 1).padStart(2, '0')
    const state = date === selected ? 'active' : date === today ? 'today' : ''
    const done = ctx.g.crowns.includes(date)
    return button(
      date,
      done ? icon('crown') : String(i + 1),
      state,
      'aria-label="' +
        date +
        (done ? ' complete' : '') +
        '" ' +
        (date > today || date < start ? 'disabled' : ''),
    )
  })
  const rewards = ['1 gem', '1 extra tube', '3 gems', '5 gems + 2 tubes']
  const progress = goals
    .map(
      (goal, i) =>
        '<span class="' +
        (count >= goal ? 'done' : '') +
        '" title="' +
        rewards[i] +
        '">' +
        icon(i === 3 ? 'trophy' : 'chest') +
        goal +
        '</span>',
    )
    .join('')
  const done = ctx.g.crowns.includes(selected)
  const paid = selected !== today && !done && ctx.resume !== selected
  const action = done
    ? 'Completed'
    : paid
      ? tag('AD') + ' Play ' + first.toLocaleDateString('en-US', { month: 'short' }) + ' ' + day
      : ctx.resume === selected
        ? 'Resume'
        : 'Play today'
  panel(
    ctx,
    'Daily Challenge',
    '<div class="l-nav">' +
      nav +
      '</div>' +
      '<div class="l-days">' +
      [...'SMTWTFS'].map((d) => '<b>' + d + '</b>').join('') +
      times(first.getDay(), () => '<i></i>') +
      days +
      '</div>' +
      button(
        'goals',
        '<b>' + icon('crown') + count + '</b>' + progress,
        'l-goals',
        'aria-label="Monthly rewards"',
      ) +
      button('start', action, 'green', done ? 'disabled' : ''),
    (act) => {
      if (act === 'prev' || act === 'next') {
        let date = localDay(new Date(y, m - 1 + (act === 'prev' ? -1 : 1), 1).getTime())
        if (date < start) date = start
        if (date <= today) calendar(ctx, date.slice(0, 7) === today.slice(0, 7) ? today : date)
      } else if (act === 'goals') {
        panel(
          ctx,
          'Crown Trail',
          '<div>' +
            monthLabel +
            ' · ' +
            ctx.g.gems +
            ' gems saved</div>' +
            goals
              .map(
                (goal, i) =>
                  '<div class="l-info"><span>' +
                  icon(count >= goal ? 'crown' : i === 3 ? 'trophy' : 'chest') +
                  goal +
                  '</span><b>' +
                  rewards[i] +
                  '</b></div>',
              )
              .join('') +
            '<div class="l-copy">Win a crown each day. Prizes arrive automatically at each milestone.</div>' +
            button('back', 'Back to calendar'),
          (key) => {
            if (key === 'back') calendar(ctx, selected)
          },
        )
      } else if (act === 'start') {
        if (localDay(ctx.now()) !== today) return calendar(ctx)
        if (done) return
        const play = () => ctx.daily(selected)
        if (paid) ctx.ad(play)
        else play()
      } else if (act >= start && act <= today && /^\d{4}-\d{2}-\d{2}$/.test(act)) calendar(ctx, act)
    },
  )
}

function chest(ctx: MetaContext, sign: boolean) {
  const { g } = ctx
  const total = sign ? 7 : 3
  const missing = sign && canRestore(g, ctx.now())
  const amount = sign ? g.checkDays : g.streak
  const complete = amount === total && !missing
  const message = sign
    ? 'Win a puzzle each day for 7 days to earn two extra tubes.'
    : 'Win three levels in a row to start the next one with a magnetic ball.'
  const body =
    '<div class="l-chest"><div>' +
    icon('chest') +
    '</div><span>' +
    icon(sign ? 'tube0' : 'magnet') +
    '</span></div>' +
    '<div class="l-track">' +
    times(
      total,
      (i) =>
        '<span class="' + (i < amount ? 'done' : '') + '">' + (i < amount ? icon('star') : i + 1) + '</span>',
    ) +
    '</div>' +
    '<div class="l-copy">' +
    (missing ? 'Keep your streak after missing up to two days.' : message) +
    '</div>' +
    (missing
      ? button('restore', tag('AD') + ' Restore streak', 'green') + button('reset', 'Start over', 'orange')
      : button(complete ? 'open' : 'done', complete ? 'Open chest' : 'Got it', 'green'))
  panel(ctx, sign ? 'Seven Moons' : 'Win Streak', body, (act) => {
    if (act === 'restore' && missing) {
      ctx.ad(() => {
        const ok = restore(g, ctx.now())
        ctx.save()
        chest(ctx, true)
        ctx.toast(ok ? 'Streak restored' : 'Recovery window ended')
      })
    }
    if (act === 'reset' && missing) {
      resetCheck(g, ctx.now())
      ctx.save()
      chest(ctx, true)
    }
    if (act === 'done') ctx.close()
    if (act === 'open' && complete) {
      // Growth grants at settlement. Replaying the animation cannot duplicate inventory.
      document.querySelector('.l-chest')?.classList.add('opened')
      const btn = document.querySelector<HTMLButtonElement>('.l-panel [data-act="open"]')
      if (btn) {
        btn.dataset.act = 'done'
        btn.textContent = 'Great!'
      }
      ctx.sound('collect_coin')
      const copy = document.querySelector('.l-copy')
      if (copy)
        copy.textContent = sign
          ? 'Two extra tubes added to your collection.'
          : 'Magnetic ball unlocked for the next level!'
    }
  })
}

function ranks(ctx: MetaContext, weekly: boolean) {
  const board = leaderboard(ctx.g, weekly, ctx.now())
  ctx.save()
  const tabs = button('day', 'Daily', weekly ? '' : 'gold') + button('week', 'Weekly', weekly ? 'gold' : '')
  const rows = board.rows.map((row, i) => {
    const rank = i + 1
    return (
      '<div class="l-row ' +
      (row.me ? 'me' : '') +
      '"><b>' +
      rank +
      '</b><span>' +
      (rank < 4 ? icon('crown') : '') +
      (row.me ? 'You' : row.name) +
      '</span><b>' +
      row.score +
      '</b></div>'
    )
  })
  const me = board.rows.find((row) => row.me)
  const summary =
    '<div class="l-info"><span>' + icon('trophy') + board.tier + '</span><time class="l-timer"></time></div>'
  panel(
    ctx,
    'Moon League',
    '<div class="l-tabs">' +
      tabs +
      '</div>' +
      summary +
      '<div class="l-list">' +
      rows.join('') +
      '</div>' +
      button('me', 'You · #' + board.rank + ' · ' + (me?.score ?? 0) + (weekly ? ' wins' : ' points')) +
      '<div class="l-copy">' +
      (textOnly(board.notice) ||
        (weekly ? 'Top 10 move up. Top 40 earn coins.' : 'Top 10 earn up to 8 extra tubes.')) +
      '</div>',
    (act) => {
      if (act === 'day' || act === 'week') ranks(ctx, act === 'week')
      if (act === 'me')
        document.querySelector('.l-row.me')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    },
  )
  const timer = document.querySelector('.l-timer')
  function tick() {
    if (!timer?.isConnected) return
    const seconds = Math.max(0, Math.ceil((board.ends - ctx.now()) / 1000))
    if (!seconds) return ranks(ctx, weekly)
    timer.textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':')
    setTimeout(tick, 1000)
  }
  tick()
}

function wheel(ctx: MetaContext, angle = 0, message = '') {
  const used = spinCount(ctx.g, ctx.now())
  const paid = used > 0
  const symbols = ['coin', 'tube0', 'ball1', 'undo', 'coin', 'undo', 'tube0', 'coin']
  const prizes = ['30', '×2', 'Rare', '×2', '50', '×1', '×1', '100']
  const slices = WHEEL.map(
    (prize, i) =>
      '<div style="transform:rotate(' +
      i * 45 +
      'deg)" title="' +
      prize.label +
      ' · ' +
      prize.weight +
      '%">' +
      '<span>' +
      icon(symbols[i]) +
      prizes[i] +
      '</span></div>',
  ).join('')
  const cta =
    used >= 4
      ? 'Come back tomorrow'
      : paid
        ? tag('AD') + ' Spin again · ' + (4 - used) + ' left'
        : 'Free spin'
  let spinning = false
  panel(
    ctx,
    'Lucky Orbit',
    '<div class="l-wheel"><div class="l-dial" style="transform:rotate(' +
      angle +
      'deg)">' +
      slices +
      '</div><div class="l-hub">' +
      icon('star') +
      '</div></div><div class="l-caption" aria-live="polite">' +
      (message || 'One free spin every day') +
      '</div>' +
      button('spin', cta, 'green', used >= 4 ? 'disabled' : '') +
      '<details><summary>Prize chances</summary>' +
      WHEEL.map((p) => '<div class="l-info">' + p.label + '<b>' + p.weight + '%</b></div>').join('') +
      '</details>',
    (act) => {
      if (act !== 'spin' || spinning || used >= 4) return
      if (used !== spinCount(ctx.g, ctx.now())) return wheel(ctx)
      const roll = () => {
        const win = spin(ctx.g, ctx.now(), paid)
        if (!win) return wheel(ctx)
        spinning = true
        ctx.save()
        const dial = document.querySelector<HTMLElement>('.l-dial')
        if (!dial) return
        const btn = document.querySelector<HTMLButtonElement>('.l-panel [data-act="spin"]')
        if (btn) {
          btn.disabled = true
          btn.textContent = 'Spinning…'
        }
        const target = 360 * 5 - win.index * 45
        const animation = dial.animate(
          [{ transform: 'rotate(' + angle + 'deg)' }, { transform: 'rotate(' + target + 'deg)' }],
          { duration: 2100, easing: 'cubic-bezier(.12,.6,.2,1)', fill: 'forwards' },
        )
        animation.onfinish = () => {
          if (!dial.isConnected) return
          ctx.sound('collect_coin')
          wheel(ctx, -win.index * 45, win.message)
        }
      }
      if (paid) ctx.ad(roll)
      else roll()
    },
  )
}

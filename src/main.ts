import './style.css'
import { preload } from './art'
import { Sound } from './audio'
import { Renderer } from './render'
import { type Board, type LevelRequest, type RecordStep, GameMode } from './contracts'
import { move, canSelect, canMove, completed, won } from './core/board'
import { search } from './core/solver'
import { shuffle, eligible } from './core/shuffle'
import { type Options, load, save, override, assist, recordAd, canAd } from './systems'
import { tickGrowth, settle, localDay, qaReset, warnRestart, restartPenalty } from './growth'
import { openMeta } from './meta'
import { type Run, begin, append, apply, rewind, mainRequest, InFlightReservation } from './run'
import {
  $,
  main,
  scrim,
  adLayer,
  toast,
  backdrop,
  icon,
  button,
  mount,
  modifiers,
  welcome,
  hud,
  banner,
  canExtend,
  safeBounds,
} from './ui'

const canvas = $('canvas') as HTMLCanvasElement
const renderer = new Renderer(canvas)
const reservations = new InFlightReservation()
const sound = new Sound()
const s = load()
const g = s.g
const current = () => s.run!
const playing = () => s.page === 'play' && !!s.run
const water = () => s.options.water || s.run?.request.mode === GameMode.SpecialWater
const wall = () => Date.now() + offset
let offset = 0,
  now = 0,
  last = performance.now(),
  selected = -1,
  gate = 0,
  stars = 0
let selecting = false,
  ending = false,
  dead = 0,
  misses = 0,
  winAt = 0
let solver: ReturnType<typeof search> | undefined
let solution = '',
  hint: number[] = []
let strategy: 'tube' | 'change' = 'tube'
let onDialog: (act: string) => void = () => {}
let modalAt = 0,
  mandatory = false
let endAd: ((ok: boolean) => void) | undefined
let lastTap = -Infinity
let lastDay = localDay(wall())
const ratePolicy = { finishGames: 4, gapDays: 1, lastPopGapDays: 7 }
s.installDay ??= lastDay
function suggestRating() {
  const today = Date.parse(localDay(wall()))
  const days = (key: unknown) => (typeof key === 'string' ? (today - Date.parse(key)) / 86400000 : Infinity)
  if (
    !s.rating &&
    g.wins >= ratePolicy.finishGames &&
    days(s.installDay) >= ratePolicy.gapDays &&
    days(s.lastRatingDay) >= ratePolicy.lastPopGapDays
  ) {
    s.lastRatingDay = localDay(wall())
    persist()
    rating()
  }
}
type Cue = { at: number; call: () => void; step?: RecordStep }
let cues: Cue[] = []
function later(delay: number, call: () => void, step?: RecordStep) {
  cues.push({ at: now + delay, call, step })
  cues.sort((a, b) => a.at - b.at)
}
function persist() {
  if (!save(s)) toast('Private storage unavailable · session only')
}
function refresh() {
  backdrop(s)
  canvas.hidden = !playing()
  if (playing()) hud(s, stars, selecting)
  else welcome(s)
  banner(s)
}
function resize() {
  if (!playing()) return
  const { top, bottom, starX, starY } = safeBounds(current())
  renderer.resize(innerWidth, innerHeight, top, bottom, starX, starY)
}
function close() {
  scrim.hidden = true
  scrim.replaceChildren()
  mandatory = false
  main.inert = false
  refresh()
  resize()
}
function dialog(title: string, html: string, action: (act: string) => void, style = '', required = false) {
  mandatory = required
  onDialog = action
  modalAt = performance.now()
  scrim.className = style
  scrim.hidden = false
  main.inert = true
  mount(
    scrim,
    '<section role="dialog" aria-modal="true">' +
      (required ? '' : button('close', '×', 'close orange')) +
      '<h1></h1><div class="content">' +
      html +
      '</div></section>',
  )
  $('section h1').textContent = title
}
function menu(title: string, html: string, action: (act: string) => void, style = '', required = false) {
  dialog(title, '<div class="menu">' + html + '</div>', action, style, required)
}
function pauseAudio() {
  sound.pause(!adLayer.hidden || document.hidden)
}
function ad(action: () => void, reward = true) {
  if (endAd) return
  const kind = s.ads.mock
  const duration = kind === 'timeout' ? 8000 : kind === 'fail' ? 430 : kind === 'cancel' ? 730 : 1500
  adLayer.hidden = false
  scrim.inert = main.inert = true
  banner(s)
  pauseAudio()
  mount(
    adLayer,
    '<section><h1>' +
      (reward ? 'Reward video' : 'Intermission') +
      '</h1><div class="menu">' +
      icon('ad') +
      '<p>Offline preview · ' +
      (kind === 'timeout' ? 'Waiting for ad' : 'No connection needed') +
      '</p><progress max="' +
      duration +
      '" value="0"></progress>' +
      button('cancelAd', 'Close', 'plain') +
      '</div></section>',
  )
  const start = performance.now()
  const timer = setInterval(() => {
    const elapsed = performance.now() - start
    ;($('#ad progress') as HTMLProgressElement).value = elapsed
    if (elapsed >= duration) endAd?.(kind === 'ok')
  }, 25)
  endAd = (ok) => {
    clearInterval(timer)
    endAd = undefined
    adLayer.hidden = true
    adLayer.replaceChildren()
    scrim.inert = false
    main.inert = !scrim.hidden
    pauseAudio()
    last = performance.now()
    if (ok) recordAd(s.ads, g.wins, wall(), reward)
    if (ok || !reward) action()
    else
      toast(kind === 'timeout' ? 'Ad timed out' : kind === 'fail' ? 'Ad unavailable' : 'Closed · no reward')
    persist()
    banner(s)
  }
}
function interstitial(where: 'new' | 'replay' | 'next', action: () => void) {
  if (canAd(s.ads, g.wins, where, wall())) ad(action, false)
  else action()
}
function meta(name: string) {
  openMeta(name, {
    g,
    skins: s.skins,
    now: wall,
    resume: s.calendar?.request.day,
    save: () => {
      persist()
      backdrop(s)
    },
    ad,
    close,
    toast,
    dialog,
    daily: (day) => {
      if (s.run?.request.mode !== 3) s.main = s.run
      const run =
        s.calendar?.request.day === day ? s.calendar : begin({ level: Number(day.slice(-2)), mode: 3, day })
      s.calendar = null
      start(run)
    },
    sound: (name) => sound.play(name),
  })
}
function reset() {
  cues = []
  selected = -1
  selecting = ending = false
  dead = misses = gate = winAt = 0
  solver = undefined
  solution = ''
  hint = []
  reservations.clear()
  sound.duck(false)
}
function home() {
  reset()
  if (s.run?.request.mode === 3) {
    s.calendar = s.run.result ? null : s.run
    s.run = s.main
    s.main = null
  }
  if (s.run?.result) s.run = null
  s.page = 'home'
  close()
  persist()
  suggestRating()
}
function start(run: Run) {
  reset()
  s.page = 'play'
  s.run = run
  stars = run.stars
  close()
  renderer.spawn(run.board, now)
  if (run.result) {
    ending = true
    result()
  } else if (won(run.board)) {
    if (isLucky(run)) cookie()
    ending = true
    later(1400, () => finish(false))
  } else {
    analyze()
    if (isLucky(run)) cookie()
  }
  persist()
}
function isLucky(r: Run) {
  return (
    !r.cookie &&
    r.board.cookie &&
    r.board.tubes.some((t) => completed(t) && t.balls[0].color === r.board.cookie)
  )
}
function nextRun() {
  start(begin(mainRequest(g.level, g.streak === 3, s.options.water)))
}
function play() {
  if (s.run) start(s.run)
  else interstitial('new', nextRun)
}
function finish(skip: boolean) {
  const run = current()
  if (run.result) return
  ending = true
  run.result = {
    ...settle(
      g,
      run.id,
      run.request.mode,
      run.request.level,
      run.request.day || '',
      wall(),
      skip,
      run.board.tubes.filter(completed).length,
    ),
    skip,
  }
  persist()
  sound.duck(true)
  if (!skip) {
    renderer.win(now)
    sound.play('success')
    sound.vibrate('LevelWin')
    winAt = now
  }
  result()
}
function result() {
  const run = current(),
    award = run.result!
  const daily = run.request.mode === 3
  banner(s)
  sound.duck(true)
  menu(
    award.skip ? 'Level skipped' : daily ? 'Crown collected' : 'Beautiful sort!',
    icon(daily ? 'crown' : award.skip ? 'skip' : 'trophy') +
      '<strong>' +
      (daily ? run.request.day : 'Level ' + run.request.level) +
      ' · ' +
      run.turns.length +
      (run.turns.length === 1 ? ' move' : ' moves') +
      '</strong>' +
      (award.coins ? '<div class="reward">' + icon('coin') + '+<span id="earned"></span></div>' : '') +
      (award.message && !award.skip ? '<p id="earnedMsg"></p>' : '') +
      (!daily && run.request.level >= 3
        ? '<div>Coin chest · ' +
          g.coinProgress +
          ' / 4</div><progress max="4" value="' +
          g.coinProgress +
          '"></progress>'
        : '') +
      button('next', daily ? 'Calendar' : 'Next level', 'pill green') +
      (award.coins && !award.doubled ? button('double', icon('ad') + ' Double coins', 'pill gold') : '') +
      button('home', 'Home', 'plain'),
    (act) => {
      if (act === 'home') home()
      if (act === 'next') {
        if (daily) {
          home()
          meta('daily')
        } else interstitial('next', nextRun)
      }
      if (act === 'double' && !award.doubled && award.coins)
        ad(() => {
          if (award.doubled) return
          award.doubled = true
          g.coins += award.coins
          sound.play('collect_coin')
          persist()
          result()
        })
    },
    'strong win',
    true,
  )
  if ($('#earnedMsg')) $('#earnedMsg').textContent = award.message
  const node = $('#earned')
  if (node) {
    const start = performance.now()
    function count(t: number) {
      const p = Math.min(1, Math.max(0, (t - start) / 600))
      node.textContent = String(
        Math.round(award.coins * (award.doubled ? 2 : 1) * (p === 1 ? 1 : 1 - 2 ** (-10 * p))),
      )
      if (p < 1 && node.isConnected) requestAnimationFrame(count)
    }
    requestAnimationFrame(count)
  }
}
function cookie() {
  const run = current()
  if (run.cookie) return
  function collect() {
    if (run.cookie) return
    run.cookie = true
    g.coins += 25
    persist()
    sound.play('collect_coin')
    menu(
      'Your fortune',
      '<div class="split">' +
        icon('cookie') +
        icon('cookie') +
        '</div>' +
        '<p>Even a small moon can light the way.<br>小小月光，也能照亮前路。</p><strong>+25 coins</strong>' +
        button('done', 'Continue', 'green pill'),
      close,
      'strong cookie',
      true,
    )
  }
  menu('A lucky find', icon('cookie') + button('crack', 'Crack it!', 'green pill'), collect, 'strong', true)
}
function free() {
  return playing() && !ending && now >= gate && scrim.hidden && adLayer.hidden
}
function analyze() {
  solver = search(current().board)
  solution = ''
  hint = []
  dead = misses = 0
  const tip = $('#tip')
  if (tip && !tip.hidden) {
    tip.hidden = true
    resize()
  }
  for (const el of main.querySelectorAll('#tools button')) el.classList.remove('breath', 'alert')
}
function updateAnalysis() {
  if (!free() || selecting || reservations.until > now) return
  if (solver) {
    const next = solver.next()
    if (!next.done) return
    solver = undefined
    solution = next.value.status
    const first = next.value.path[0]
    if (first) hint = [first.from, first.to]
    if (solution === 'ExhaustedUnsolvable') dead = now + 1000
    if (solution === 'ZeroLegalMoves') dead = now
  }
  if (dead && now >= dead) {
    const run = current()
    const act = canExtend(run) ? 'add' : run.board.tubes.some(eligible) ? 'shuffle' : 'undo'
    const el = $('#tools [data-act="' + act + '"]')
    const strong = now - dead >= 1100
    el?.classList.toggle('breath', !strong)
    el?.classList.toggle('alert', strong)
    if (strong && $('#tip').hidden) {
      $('#tip').textContent = 'No way through · try ' + act + ' or restart'
      $('#tip').hidden = false
      resize()
    }
  }
}
function rescue() {
  menu(
    'Need more space?',
    icon('add') +
      '<p>Try another route with an empty tube or take back a move.</p>' +
      (canExtend(current()) ? button('add', 'Add tube', 'pill green') : '') +
      button('undo', 'Undo', 'pill') +
      button('shuffle', 'Shuffle', 'pill') +
      button('restart', 'Restart', 'plain'),
    (act) => {
      close()
      handle(act)
    },
  )
  misses = 0
}
function setSelection(i: number) {
  if (i < 0 && selected >= 0)
    later(100, () => {
      sound.play('ball', 1, 0.5)
      sound.vibrate('CancelMove')
    })
  selected = i
  renderer.select(i, now)
  if (i >= 0) {
    sound.play('pipe_clk', 1, 0.63)
    sound.vibrate('SelectTube')
  }
  const text = $('#instruction span')
  if (text) text.textContent = i < 0 ? 'Tap the single marble' : 'Now tap the other tube'
}
function reject(i: number) {
  renderer.invalid(i, now)
  sound.play('invalid_bump')
  sound.vibrate('InvalidLock')
  if (dead && now >= dead && ++misses >= 2) {
    rescue()
    return
  }
  const t = current().board.tubes[i]
  if (t.vine || t.curtain || t.limit === 0) toast('Seal another tube to unlock')
  else if (t.balls.at(-1)?.ice) toast('Move other marbles to melt the frost')
}
function pick(i: number) {
  if (!free()) return
  const r = current(),
    b = r.board
  renderer.skipIntro()
  if (selecting) {
    if (i >= 0 && eligible(b.tubes[i])) {
      const record = shuffle(b, i)
      if (record && g.shuffles > 0) {
        g.shuffles--
        selecting = false
        transfer(record)
        return
      }
    }
    selecting = false
    refresh()
    return
  }
  if (i < 0) {
    setSelection(-1)
    return
  }
  if (reservations.locked(i, now)) return
  if (
    r.request.level === 1 &&
    !r.request.day &&
    !r.board.flags &&
    !r.turns.length &&
    i !== (selected === 1 ? 0 : 1) &&
    i !== selected
  ) {
    reject(i)
    return
  }
  if (selected === i) {
    setSelection(-1)
    return
  }
  if (selected >= 0 && canMove(b, selected, i)) {
    const from = b.tubes[selected]
    if (from.balls.at(-1)?.magnet && reservations.until > now) return
    transfer(move(b, selected, i))
    return
  }
  if (dead && now >= dead && selected >= 0 && canSelect(b, i) && ++misses >= 2) {
    setSelection(-1)
    rescue()
    return
  }
  if (canSelect(b, i)) {
    setSelection(i)
    if (s.options.auto && reservations.until <= now) {
      const matches = b.tubes.flatMap((t, j) =>
        t.balls.length &&
        canMove(b, i, j) &&
        t.balls.every((ball) => ball.color === b.tubes[i].balls.at(-1)!.color)
          ? [j]
          : [],
      )
      if (matches.length === 1) transfer(move(b, i, matches[0]))
    }
  } else {
    setSelection(-1)
    reject(i)
  }
}
function transfer(record: RecordStep, undo = false) {
  const r = current()
  selected = -1
  if (!undo) apply(r, record)
  const duration = renderer.step(record, now, undo, r.combo)
  const cue = (delay: number, fn: () => void) => later(delay, fn, record)
  reservations.reserve(record, now, duration)
  if (undo || record.kind !== 'move') gate = now + duration
  if (undo) sound.play('undo')
  else if (record.kind === 'shuffle') {
    cue(883, () => {
      sound.play('ball')
      sound.vibrate('SelectTube')
    })
  } else {
    sound.play('pipe_clk', 1, 0.63)
    const departure = performance.now()
    for (let k = 0; k < record.count; k++)
      cue(220 + k * 45, () => {
        sound.play('ball', undefined, 1, departure + 220 + k * 45)
        sound.vibrate('MoveLand')
        if (water()) sound.play('water_splash')
      })
    if (record.kind === 'magnet') cue(220 + 45 * (record.count - 1), () => sound.play('magnet'))
    if (record.limitOutTubeId !== undefined) sound.play('limit_vine_break')
    if (record.revealedQuestionBallIds.length) cue(100, () => sound.play('pipe_clk', 1.15))
    if (record.thawedFrozenDeltas.length) cue(duration, () => sound.play('ice_crack'))
    if (record.unlockedCurtainTubeIds.length) cue(duration, () => sound.play('curtain_open'))
    if (record.unlockedVineTubeIds.length) cue(duration, () => sound.play('vine'))
    if (record.wasTargetCompletedAfter) {
      const combo = r.combo
      const contact = duration + (s.skins.effect === 'EFFECT_none' ? 200 : 360)
      cue(duration, () => sound.play('pipe_success'))
      cue(contact, () => sound.vibrate('TubeComplete'))
      if (combo) cue(contact + 40, () => sound.praise(combo))
      for (let i = 0; i < 3; i++)
        cue(contact + 460 + i * 50, () => {
          stars = Math.min(stars + 1, r.stars)
          const el = $('#stars')
          if (el) {
            el.querySelector('span')!.textContent = String(stars)
            el.animate(
              [{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }],
              120,
            )
          }
        })
      if (record.colorId === r.board.cookie && !r.cookie) cue(duration + 960, cookie)
    }
  }
  if (won(r.board)) {
    ending = true
    later(reservations.until - now + 1400, () => finish(false))
  } else analyze()
  refresh()
  persist()
}
function undo() {
  const r = current()
  if (!r.turns.length) {
    toast('Make a move first')
    return
  }
  if (!r.undo && !g.bonusUndo) {
    ad(() => {
      r.undo = 5
      refresh()
      toast('5 undos ready')
    })
    return
  }
  const step = r.turns.at(-1)!.record
  // Cancel any unplayed sound and HUD events belonging to the reverted turn.
  cues = cues.filter((c) => c.step !== step)
  if (r.undo) r.undo--
  else g.bonusUndo--
  const record = rewind(r)!
  stars = Math.min(stars, r.stars)
  transfer(record, true)
}
function addTube(freeGift = false) {
  const r = current()
  if (!freeGift && !canExtend(r)) {
    toast('Two extra tubes per puzzle')
    return
  }
  const extend = r.board.tubes.at(-1)?.partial
  if (!freeGift && !extend && !g.tubes) {
    ad(() => {
      g.tubes++
      addTube()
    })
    return
  }
  if (!append(r, !freeGift && (s.options.segments || !!extend), freeGift)) return
  if (!freeGift && !extend) g.tubes--
  gate = now + 380
  renderer.add(r.board, now)
  sound.play('add_pipe')
  analyze()
  refresh()
  persist()
}
function shuffleMode() {
  if (!current().board.tubes.some(eligible)) {
    toast('No mixed tubes to shuffle')
    return
  }
  if (!g.shuffles) {
    ad(() => {
      g.shuffles++
      shuffleMode()
    })
    return
  }
  selecting = true
  refresh()
}
function restart() {
  const old = current()
  function replay() {
    const n = old.turns.length
    const daily = old.request.mode === 3
    if (!daily) restartPenalty(g, n)
    const offer = [1, 4].includes(old.request.mode) ? assist(s, old.request.level, n, wall(), strategy) : null
    const run = begin(old.request, old.initial)
    if (old.replaced) {
      const kept = old.board.tubes.slice(old.initial.tubes.length).map((t) => ({ ...t, balls: [] }))
      run.initial = run.board = { ...run.initial, tubes: run.initial.tubes.concat(kept) }
    }
    run.replaced = old.replaced
    run.added = old.replaced ? old.added : 0
    run.cookie = old.cookie
    start(run)
    if (offer)
      menu(
        'A little help',
        icon('gift') +
          '<p>' +
          (offer === 'tube'
            ? 'Take a free tube for this attempt.'
            : 'Try a gentler puzzle and keep your extra tubes.') +
          '</p>' +
          button('accept', 'Accept', 'pill green'),
        () => {
          close()
          if (offer === 'tube') {
            addTube(true)
            return
          }
          const colors = new Set(old.initial.tubes.flatMap((t) => t.balls.map((ball) => ball.color))).size
          const replacement = begin({
            ...old.request,
            flags: 0,
            colors: Math.max(3, colors - 1),
            seed: s.difficultyAssistState.cursor,
          })
          replacement.added = old.added
          replacement.cookie = old.cookie
          replacement.replaced = true
          const extra = old.board.tubes.slice(old.initial.tubes.length).map((t) => ({ ...t, balls: [] }))
          replacement.initial = replacement.board = {
            ...replacement.board,
            tubes: replacement.board.tubes.concat(extra),
          }
          start(replacement)
        },
      )
  }
  const confirm = () => interstitial('replay', replay)
  if (old.request.mode !== 3 && warnRestart(g, old.turns.length)) {
    menu(
      'Break your streak?',
      icon('chest') +
        '<p>Restarting now will clear your ' +
        g.streak +
        ' wins.</p>' +
        button('confirmRestart', 'Restart', 'orange pill') +
        button('keep', 'Keep playing', 'pill green'),
      (a) => (a === 'keep' ? close() : confirm()),
    )
  } else confirm()
}
function settings() {
  const labels: Record<keyof Options, string> = {
    sound: 'Sound effects',
    music: 'Piano music',
    vibration: 'Haptics',
    patterns: 'Colour symbols',
    auto: 'Auto stack',
    water: 'Water mode',
    segments: 'Add by slot',
  }
  const switches = (Object.keys(labels) as (keyof Options)[])
    .map(
      (k) =>
        '<button class="setting" data-act="' +
        k +
        '" aria-pressed="' +
        s.options[k] +
        '">' +
        labels[k] +
        '<i>' +
        (s.options[k] ? 'ON' : 'OFF') +
        '</i></button>',
    )
    .join('')
  const scroll = scrim.querySelector('.content')?.scrollTop || 0
  menu(
    'Settings',
    (playing()
      ? '<div class="bar">' +
        button('home', icon('home') + ' Home') +
        button('shop', icon('shop') + ' Skins') +
        '</div>'
      : '') +
      button('qa', 'Play lab · QA', 'gold pill') +
      switches +
      button('remove', s.ads.removed ? 'Restore purchase' : 'Remove ads', 'pill') +
      '<div class="bar">' +
      button('terms', 'Privacy') +
      button('notes', 'Feedback') +
      button('rate', 'Rate') +
      '</div>',
    (act) => {
      if (Object.hasOwn(labels, act)) {
        const key = act as keyof Options
        override(s, key, !s.options[key])
        if (key === 'water') {
          for (const run of [s.run, s.main])
            if (run && [1, 4].includes(run.request.mode)) run.request.mode = s.options.water ? 4 : 1
          persist()
        }
        sound.configure(s.options)
        settings()
      } else if (act === 'remove') {
        if (s.ads.removed) {
          toast('No ads · purchase restored')
          return
        }
        menu(
          'Remove ads',
          icon('ad') +
            '<p>Hide banners and intermissions on this device. Reward videos stay optional. Offline simulation only, no charge.</p>' +
            button('buy', 'Simulate purchase', 'green pill'),
          () => {
            s.ads.removed = true
            persist()
            banner(s)
            settings()
            toast('Ads removed')
          },
        )
      } else if (act === 'terms')
        menu(
          'Privacy & terms',
          '<p>Moon Marbles saves progress, preferences and optional notes in this browser. Clearing local storage erases them. Offline play only. No accounts, tracking or real purchases.</p>' +
            button('back', 'Back'),
          settings,
        )
      else if (act === 'notes') {
        menu(
          'Feedback',
          '<p>Keep a note on this device for playtesting. Nothing is sent.</p><textarea aria-label="Feedback" rows="4" maxlength="500"></textarea>' +
            button('store', 'Save locally', 'green pill'),
          () => {
            s.notes = ($('textarea') as HTMLTextAreaElement).value
            persist()
            settings()
          },
        )
        ;($('textarea') as HTMLTextAreaElement).value = s.notes
      } else if (act === 'rate') rating()
      else handle(act)
    },
    'light',
  )
  $('.content').scrollTop = scroll
}
function rating() {
  menu(
    'How was your game?',
    '<p>Private rating · stored on this device</p><div class="bar">' +
      [1, 2, 3, 4, 5].map((i) => button('rate' + i, String(i), i === s.rating ? 'gold' : '')).join('') +
      '</div>',
    (act) => {
      s.rating = Number(act.slice(-1))
      persist()
      close()
      toast('Rating saved')
    },
  )
}
function preset(kind: string) {
  const layouts: Record<string, number[][]> = {
    blocked: [
      [1, 2, 1, 2],
      [2, 1, 2, 1],
    ],
    trapped: [[3, 2, 1, 3], [2, 1, 3, 3], [2, 2, 1, 1], []],
    combo: [...[1, 2, 3, 4, 5, 6, 7].flatMap((n) => [[n, n, (n % 7) + 1, (n % 7) + 1], []]), []],
  }
  const board: Board = {
    flags: 0,
    tubes: layouts[kind].map((row, i) => ({
      capacity: 4,
      balls: row.map((color, j) => ({ id: i + '-' + j, color })),
    })),
  }
  const r = begin({ mode: 1, level: Math.max(2, g.level) }, board)
  // Seven real setup moves leave seven split pairs ready for the praise ladder.
  if (kind === 'combo') for (let i = 0; i < 7; i++) apply(r, move(r.board, 2 * i, 2 * ((i + 1) % 7) + 1))
  start(r)
}
function jump(request: LevelRequest) {
  const run = begin(request)
  g.level = request.level
  g.wins = g.level - 1
  s.main = null
  start(run)
}
function lab() {
  const ads = s.ads
  const old = scrim.classList.contains('lab') ? $('.content').scrollTop : 0
  const gap = Math.max(0, Math.ceil((60000 + Math.max(ads.lastAd, ads.lastReward) - wall()) / 1000))
  const items = modifiers.map(([name], i) => button('flag' + (1 << i), name)).join('')
  dialog(
    'Play lab',
    '<div class="qa"><small class="wide">Offline QA · jumps replace current progress</small>' +
      '<input aria-label="Level" id="jump" type="number" min="1" max="999999" value="' +
      g.level +
      '">' +
      button('jump', 'Go to level', 'green') +
      button('dense', '15 tubes') +
      button('tall', '8 marbles') +
      button('standard', '14 tubes') +
      button('six', '6 marbles') +
      items +
      button('combo', 'Seal chain') +
      button('blocked', 'No moves') +
      button('trapped', 'No solution') +
      button('none', 'Starlight') +
      button('stopper', 'Cork') +
      button('candle', 'Candle') +
      button('mint', 'Mint sky') +
      button('checkreset', 'Reset races & check-in') +
      button('advance', 'Next day') +
      button('empty', 'Zero tools') +
      button('fill', 'Restock') +
      '<label class="wide">Mock video</label><select aria-label="Mock video" id="mock">' +
      ['ok', 'cancel', 'fail', 'timeout']
        .map((key) => '<option ' + (ads.mock === key ? 'selected' : '') + '>' + key + '</option>')
        .join('') +
      '</select>' +
      button('adSwitch', ads.removed ? 'Ads off' : 'Ads on') +
      button('cool', '+61 seconds') +
      button('tryAd', 'Test video') +
      '<small class="wide">Ad cooldown ' +
      gap +
      's · ' +
      g.wins +
      ' wins</small>' +
      button('strategy', 'Help · ' + strategy) +
      button('hint', 'Hint') +
      '<small class="wide">Changes are saved locally. No payments or network.</small></div>',
    (act) => {
      const level = Math.max(
        1,
        Math.min(999999, Math.floor(Number(($('#jump') as HTMLInputElement).value)) || 1),
      )
      switch (act) {
        case 'jump':
          jump(mainRequest(level, g.streak === 3, s.options.water))
          return
        case 'dense':
        case 'standard':
        case 'six':
        case 'tall': {
          const depth = act === 'tall' ? 8 : act === 'six' ? 6 : 4
          jump({
            level: 60,
            mode: depth === 4 ? 1 : 2,
            flags: 0,
            depth,
            colors: depth === 6 ? 10 : 12,
            empty: act === 'dense' ? 3 : 2,
          })
          return
        }
        case 'combo':
        case 'blocked':
        case 'trapped':
          preset(act)
          return
        case 'checkreset':
          qaReset(g, wall())
          toast('Races reset · one day missed')
          break
        case 'advance':
          offset += 86400000
          tickGrowth(g, wall())
          break
        case 'cool':
          ads.lastAd = Math.max(0, ads.lastAd - 61000)
          ads.lastReward = Math.max(0, ads.lastReward - 61000)
          break
        case 'tryAd':
          ad(() => {
            lab()
            toast('Reward callback received')
          })
          return
        case 'adSwitch':
          ads.removed = !ads.removed
          break
        case 'empty':
        case 'fill': {
          const n = act === 'fill' ? 2 : 0
          g.tubes = g.shuffles = n
          g.bonusUndo = 0
          if (s.run) s.run.undo = n ? 5 : 0
          toast(n ? 'Tools restocked' : 'Tools depleted')
          break
        }
        case 'mint':
          s.skins.theme = 'THEME_2'
          break
        case 'stopper':
        case 'candle':
        case 'none':
          s.skins.effect = 'EFFECT_' + act
          break
        case 'strategy':
          strategy = strategy === 'tube' ? 'change' : 'tube'
          break
        case 'hint':
          close()
          toast(hint.length ? 'Tube ' + (hint[0] + 1) + ' → ' + (hint[1] + 1) : solution || 'No hint yet')
          return
        default:
          if (act.startsWith('flag')) {
            jump({ level: 12, mode: 1, flags: Number(act.slice(4)), colors: 5 })
            return
          }
      }
      persist()
      refresh()
      lab()
    },
    'lab',
  )
  $('#mock').onchange = () => {
    ads.mock = ($('#mock') as HTMLSelectElement).value as typeof ads.mock
    persist()
  }
  $('.content').scrollTop = old
}
function handle(act: string) {
  if (act === 'home') {
    home()
    return
  }
  if (act === 'qa') {
    lab()
    return
  }
  if (['daily', 'streak', 'wheel', 'checkin', 'dayRank', 'weekRank', 'shop'].includes(act)) {
    meta(act)
    return
  }
  if (act === 'play') {
    play()
    return
  }
  if (playing() && (!free() || reservations.until > now)) return
  if (selecting && act !== 'cancelShuffle') return
  if (selected >= 0) setSelection(-1)
  switch (act) {
    case 'rules': {
      const r = current()
      const help = modifiers
        .filter((_, i) => r.board.flags & (1 << i))
        .map(([name, key, copy]) => '<p>' + icon(key) + ' <b>' + name + '</b><br>' + copy + '</p>')
        .join('')
      menu(
        'How to play',
        '<p>Tap a tube, then tap an empty tube or a matching colour. Fill each tube with one colour. Tap a lifted marble to put it back.</p>' +
          help +
          button('done', 'Got it', 'green pill'),
        close,
      )
      break
    }
    case 'settings':
      settings()
      break
    case 'restart':
      restart()
      break
    case 'add':
      addTube()
      break
    case 'undo':
      undo()
      break
    case 'shuffle':
      shuffleMode()
      break
    case 'cancelShuffle':
      selecting = false
      refresh()
      break
    case 'skip':
      menu(
        'Skip level?',
        icon('skip') +
          '<p>Watch an offline preview to continue without a win or coins.</p>' +
          button('confirmSkip', icon('ad') + ' Skip', 'pill orange'),
        () => ad(() => finish(true)),
      )
      break
  }
}
let primary: { id: number; x: number; y: number; start: number } | null = null
let awake: WakeLockSentinel | undefined
let wakeStarted = false
async function keepAwake() {
  if (wakeStarted || !navigator.wakeLock) return
  wakeStarted = true
  try {
    awake = await navigator.wakeLock.request('screen')
    setTimeout(() => {
      void awake?.release()
    }, 600000)
  } catch {
    /* unavailable in some offline contexts */
  }
}
window.addEventListener(
  'pointerdown',
  (e) => {
    if (primary || !e.isPrimary || e.button !== 0) {
      e.preventDefault()
      return
    }
    sound.unlock()
    void keepAwake()
    const start = e.target === canvas && free() ? renderer.hit(e.clientX, e.clientY) : -2
    primary = { id: e.pointerId, x: e.clientX, y: e.clientY, start }
    if (start !== -2) canvas.setPointerCapture(e.pointerId)
  },
  true,
)
window.addEventListener(
  'pointerup',
  (e) => {
    if (primary?.id !== e.pointerId) return
    const p = primary
    primary = null
    if (p.start === -2) return
    const end = renderer.hit(e.clientX, e.clientY)
    if (end !== p.start && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 24) return
    pick(p.start)
  },
  true,
)
window.addEventListener('pointercancel', (e) => {
  if (primary?.id === e.pointerId) primary = null
})
window.addEventListener('blur', () => {
  primary = null
})
document.addEventListener('click', (e) => {
  if (primary) return
  const target = e.target as HTMLElement
  const btn = target.closest<HTMLButtonElement>('button[data-act]')
  const act = btn?.dataset.act
  if (!adLayer.hidden) {
    if (act === 'cancelAd') endAd?.(false)
    return
  }
  if (target === scrim && !mandatory && performance.now() - modalAt >= 233) {
    close()
    return
  }
  if (!act || btn?.disabled || performance.now() - lastTap < 150) return
  lastTap = performance.now()
  sound.play('btnclk')
  if (!scrim.hidden) {
    if (!scrim.contains(btn!)) return
    if (act === 'close') {
      if (!mandatory) close()
    } else onDialog(act)
  } else handle(act)
})
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  if (e.key === 'Escape' && !mandatory && adLayer.hidden) {
    if (!scrim.hidden) close()
    else if (selecting) handle('cancelShuffle')
    else if (playing()) setSelection(-1)
  }
  if (e.key === 'f') {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.().catch(() => {})
  }
})
document.addEventListener('visibilitychange', () => {
  primary = null
  last = performance.now()
  pauseAudio()
  if (document.hidden) persist()
})
window.addEventListener('pagehide', persist)
window.addEventListener('resize', resize)
function step(dt: number) {
  if (document.hidden || !adLayer.hidden || !playing()) return
  const r = current()
  if (scrim.hidden || winAt) {
    now += dt
    if (scrim.hidden && !ending) r.elapsed += dt
    while (cues.length && cues[0].at <= now) {
      cues.shift()!.call()
      if (!scrim.hidden) break
    }
  }
  updateAnalysis()
  const guide =
    r.request.level === 1 && !r.request.day && !r.board.flags && !r.turns.length && !selecting
      ? selected < 0
        ? 1
        : selected === 1
          ? 0
          : 1
      : -1
  renderer.frame(r.board, now, {
    selected,
    guide,
    shuffle: selecting,
    skins: s.skins,
    patterns: s.options.patterns,
    water: water(),
  })
}
function frame(t: number) {
  step(Math.max(0, t - last))
  last = t
  requestAnimationFrame(frame)
}
function inspectGame() {
  return {
    s,
    now,
    selected,
    selecting,
    solution,
    hint,
    busy: !free(),
    until: reservations.until,
    render: renderer.debug(),
    sound: sound.debug(),
  }
}
function visible() {
  const b = s.run?.board
  return JSON.stringify({
    page: s.page,
    dialog: scrim.querySelector('h1')?.textContent,
    ad: !adLayer.hidden,
    level: s.run?.request.level ?? g.level,
    selected,
    selecting,
    moves: s.run?.turns.length,
    undo: s.run?.undo,
    stars,
    coins: g.coins,
    coordinates: 'CSS px from top left; tube centers, balls bottom to top',
    tubes: playing()
      ? renderer.debug().tubes.map((box, i) => {
          const tube = b!.tubes[i]
          return {
            ...box,
            ...tube,
            balls: tube.curtain ? [] : tube.balls.map((ball) => (ball.hidden ? '?' : ball)),
          }
        })
      : [],
  })
}
await preload()
tickGrowth(g, wall())
sound.configure(s.options)
if (playing()) start(current())
else {
  refresh()
  persist()
}
setInterval(() => {
  const today = localDay(wall())
  if (lastDay !== today) {
    lastDay = today
    tickGrowth(g, wall())
    persist()
    if (!playing()) refresh()
  }
}, 1000)
Object.assign(window, {
  inspectGame,
  render_game_to_text: visible,
  advanceTime: (ms: number) => {
    for (let left = ms; left > 0; left -= 1000 / 60) step(Math.min(left, 1000 / 60))
    last = performance.now()
  },
})
last = performance.now()
requestAnimationFrame(frame)

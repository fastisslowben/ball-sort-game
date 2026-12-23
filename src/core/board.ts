import type { Board, RecordStep, Tube } from '../contracts'

export function completed(t: Tube): boolean {
  return (
    !t.partial && t.balls.length === t.capacity && t.balls.every((ball) => ball.color === t.balls[0].color)
  )
}

export function won(b: Board): boolean {
  return b.tubes.every((t) => !t.balls.length || completed(t))
}

export function canSelect(b: Board, i: number, allowBreakCompletedTube = false): boolean {
  const t = b.tubes[i],
    top = t?.balls.at(-1)
  return (
    !!top &&
    !t.curtain &&
    !t.vine &&
    t.limit !== 0 &&
    !top.ice &&
    !top.hidden &&
    (allowBreakCompletedTube || !completed(t))
  )
}

/** Only visible, unfrozen balls can travel in a run. A question is revealed by the move itself. */
export function run(t: Tube): number {
  const a = t.balls
  let i = a.length
  while (i && a[i - 1].color === a[a.length - 1].color && !a[i - 1].hidden && !a[i - 1].ice) i--
  return a.length - i
}

export function canMove(b: Board, from: number, to: number): number {
  const dest = b.tubes[to]
  if (
    from === to ||
    !dest ||
    dest.vine ||
    dest.curtain ||
    dest.balls.length >= dest.capacity ||
    !canSelect(b, from)
  )
    return 0
  const source = b.tubes[from]
  if (dest.balls.length && dest.balls.at(-1)!.color !== source.balls.at(-1)!.color) return 0
  return Math.min(run(source), dest.capacity - dest.balls.length)
}

// Use copy-on-write so both the undo stack and solver can share untouched parts of a board.
export function beginStep(before: Board, fromTube: number, toTube: number, count: number): RecordStep {
  return {
    before,
    after: { ...before, tubes: before.tubes.slice() },
    fromTube,
    toTube,
    kind: fromTube === toTube ? 'shuffle' : 'move',
    count,
    colorId: before.tubes[fromTube].balls.at(-1)!.color,
    revealedQuestionBallIds: [],
    thawedFrozenDeltas: [],
    unlockedCurtainTubeIds: [],
    unlockedVineTubeIds: [],
    wasTargetCompletedAfter: false,
  }
}

export function editTube(step: RecordStep, index: number): Tube {
  const tubes = step.after.tubes
  const t = tubes[index]
  if (step.before.tubes[index] === t) tubes[index] = { ...t, balls: t.balls.slice() }
  return tubes[index]
}

export function reveal(step: RecordStep, tube: Tube, slot = tube.balls.length - 1): void {
  const ball = tube.balls[slot]
  if (ball?.hidden) {
    step.revealedQuestionBallIds.push(ball.id)
    tube.balls[slot] = { ...ball, hidden: false }
  }
}

function attract(step: RecordStep, target: Tube): void {
  // Start at the top so earlier removals never invalidate later fromSlot snapshots.
  const tubes = step.after.tubes
  for (let i = 0; i < tubes.length && target.balls.length < target.capacity; i++) {
    const t = tubes[i]
    if (i === step.toTube || t.vine || t.curtain || t.limit === 0 || completed(t)) continue
    for (let j = t.balls.length - 1; j >= 0 && target.balls.length < target.capacity; j--) {
      const ball = t.balls[j]
      if (ball.color !== step.colorId || ball.ice) continue
      step.kind = 'magnet'
      ;(step.magnetSnapshot ??= []).push({ ballId: ball.id, fromTube: i, fromSlot: j })
      editTube(step, i).balls.splice(j, 1)
      target.balls.push(ball)
      reveal(step, target)
    }
    if (tubes[i] !== step.before.tubes[i]) reveal(step, tubes[i])
  }
}

function thaw(step: RecordStep): void {
  step.after.tubes.forEach((t, i) => {
    t.balls.forEach((ball, j) => {
      if (!ball.ice) return
      step.thawedFrozenDeltas.push({ ballId: ball.id, prevIce: ball.ice })
      editTube(step, i).balls[j] = { ...ball, ice: ball.ice - 1 }
    })
  })
}

function seal(step: RecordStep, target: Tube): void {
  if (!completed(target)) return
  step.wasTargetCompletedAfter = true
  target.balls.forEach((_, slot) => reveal(step, target, slot))
  const tubes = step.after.tubes
  const vine = tubes.findIndex((t) => t.vine)
  const curtain = tubes.findIndex((t) => t.curtain)
  if (vine >= 0) {
    editTube(step, vine).vine = false
    step.unlockedVineTubeIds.push(vine)
  }
  if (curtain >= 0) {
    editTube(step, curtain).curtain = false
    step.unlockedCurtainTubeIds.push(curtain)
  }
  // A full tube releases previously exhausted outlets. The current export still costs its layer.
  for (let i = 0; i < tubes.length; i++) if (step.before.tubes[i].limit === 0) delete editTube(step, i).limit
}

export function move(b: Board, from: number, to: number): RecordStep {
  const count = canMove(b, from, to)
  if (!count) throw new RangeError('Illegal tube transfer')
  const step = beginStep(b, from, to, count)
  const source = editTube(step, from),
    target = editTube(step, to)
  const moved = source.balls.splice(-count).reverse()
  let magnetic = false
  for (const ball of moved) {
    if (ball.magnet) magnetic = true
    target.balls.push(ball.magnet ? { ...ball, magnet: false } : ball)
  }
  if (source.limit !== undefined) {
    source.limit--
    step.limitOutTubeId = from
  }
  if (magnetic) attract(step, target)
  reveal(step, source)
  thaw(step)
  seal(step, target)
  return step
}

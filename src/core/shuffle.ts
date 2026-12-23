import type { Board, RecordStep, Tube } from '../contracts'
import { beginStep, canMove, editTube, reveal } from './board'

export function eligible(t: Tube): boolean {
  return !t.curtain && !t.vine && new Set(t.balls.filter((b) => !b.ice).map((b) => b.color)).size >= 2
}

/**
 * Any exportable new color can be put on top in one transposition. Check top
 * swaps first, then lower pairs that keep an already exportable color on top.
 */
export function shuffle(b: Board, i: number): RecordStep | null {
  const t = b.tubes[i]
  if (!t || !eligible(t)) return null
  const slots = t.balls.flatMap((ball, k) => (ball.ice ? [] : [k]))
  let fallback: RecordStep | null = null
  for (let hi = slots.length - 1; hi > 0; hi--) {
    for (let lo = 0; lo < hi; lo++) {
      const low = slots[lo],
        high = slots[hi]
      if (t.balls[low].color === t.balls[high].color) continue
      const step = beginStep(b, i, i, 0)
      step.shuffleSnapshot = { tubeIndex: i, prevUnfrozenOrder: slots.map((k) => t.balls[k]) }
      const tube = editTube(step, i)
      const a = tube.balls
      ;[a[low], a[high]] = [a[high], a[low]]
      reveal(step, tube)
      fallback ??= step
      if (b.tubes.some((_, j) => canMove(step.after, i, j))) return step
    }
  }
  return fallback
}

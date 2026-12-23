import { GEOMETRY } from '../core/constants';
import { BoardLayoutMetrics, TubeGeometry } from '../core/types';

/**
 * Multi-viewport responsive tube layout engine (ball_sort_design_spec.md 2.4, 2.5 & 5.1)
 * Supports 2..15 tubes across:
 * - Compact mobile portrait: 360x640 (with extreme fallback when ballDiameter < 24 CSS px)
 * - Standard full-screen mobile: 375x812
 * - Tablet landscape: 1024x768 & 1180x820 (with width clamping)
 */
export function computeBoardLayout(
  viewportWidth: number,
  viewportHeight: number,
  tubeCapacities: number[],
  bannerVisible = true
): BoardLayoutMetrics {
  const tubeCount = Math.max(1, tubeCapacities.length);
  const maxCap = Math.max(4, ...tubeCapacities);

  const isPadLayout = viewportWidth > viewportHeight;
  const uiScale = isPadLayout
    ? viewportHeight / GEOMETRY.DESIGN_HEIGHT
    : viewportWidth / GEOMETRY.DESIGN_WIDTH;

  let topBarHeight = GEOMETRY.TOP_BAR_DESIGN_PX * uiScale;
  const toolbarHeight = GEOMETRY.PROP_BTN_DESIGN_PX * uiScale;
  let bottomReserveHeight = Math.max(
    GEOMETRY.BOTTOM_RESERVE_DESIGN_PX * uiScale,
    bannerVisible ? 58 : 16
  );

  // Row distribution: <= 6 tubes => 1 row; >= 7 tubes => 2 rows (ceil(N/2) top, floor(N/2) bottom)
  const rows: number[][] = [];
  if (tubeCount <= GEOMETRY.ROW_WRAP_COUNT) {
    rows.push(Array.from({ length: tubeCount }, (_, i) => i));
  } else {
    const topCount = Math.ceil(tubeCount / 2);
    rows.push(Array.from({ length: topCount }, (_, i) => i));
    rows.push(Array.from({ length: tubeCount - topCount }, (_, i) => topCount + i));
  }
  const numRows = rows.length;
  const maxCols = Math.max(...rows.map((r) => r.length));

  // Horizontal safe width (tablet clamps to min(vw * 0.92, vh * 0.72) per design_spec 2.4)
  const safeWidth = isPadLayout
    ? Math.min(viewportWidth * 0.92, viewportHeight * 0.72)
    : viewportWidth * 0.94;

  const solveDimensions = (topPad: number, botRes: number) => {
    const boardTop = topPad + 12;
    const boardBottom = viewportHeight - botRes - toolbarHeight - 16;
    const availH = Math.max(120, boardBottom - boardTop);

    // Height envelope in units of ballDiameter (D):
    // tubeH = (maxCap * 1.04 + 0.35) * D
    // liftClearance = 1.25 * D (above top row)
    // rowGap = 1.30 * D (between row 0 bottom and row 1 top, includes lower row lift clearance)
    const tubeHRatio = maxCap * 1.04 + 0.35;
    const liftRatio = GEOMETRY.LIFT_CLEARANCE_TO_BALL;
    const rowGapRatio = GEOMETRY.ROW_GAP_TO_BALL;
    const totalHRatio =
      numRows === 1
        ? liftRatio + tubeHRatio + 0.25
        : liftRatio + tubeHRatio * 2 + rowGapRatio + 0.20;

    // Width envelope in units of ballDiameter (D):
    // tubeW = 1.24 * D, minGap = 0.20 * D
    const tubeWRatio = GEOMETRY.TUBE_WIDTH_TO_BALL;
    const minGapRatio = maxCols > GEOMETRY.AVG_SPACE_COUNT ? 0.19 : 0.22;
    const totalWRatio = maxCols * tubeWRatio + Math.max(0, maxCols - 1) * minGapRatio;

    const maxBallByH = availH / totalHRatio;
    const maxBallByW = safeWidth / totalWRatio;
    // Cap maximum ball diameter so 2-3 tube levels look proportional, not gigantic
    const maxBallCap = isPadLayout ? 54 : Math.min(50, viewportWidth * 0.135);
    const ballDiameter = Math.min(maxBallByH, maxBallByW, maxBallCap);

    return {
      boardTop,
      boardBottom,
      availH,
      ballDiameter,
      tubeWidth: ballDiameter * tubeWRatio,
      tubeHeight: ballDiameter * tubeHRatio,
      liftClearance: ballDiameter * liftRatio,
      rowGap: ballDiameter * rowGapRatio,
    };
  };

  let dims = solveDimensions(topBarHeight, bottomReserveHeight);
  let extremeFallbackApplied = false;

  // Extreme fallback from ball_sort_design_spec.md 2.5 (e.g. 360x640 with 14 tubes cap=8)
  if (dims.ballDiameter < 24 && !isPadLayout) {
    extremeFallbackApplied = true;
    topBarHeight = Math.max(44, topBarHeight - 12);
    bottomReserveHeight = bannerVisible ? 58 : 12;
    dims = solveDimensions(topBarHeight, bottomReserveHeight);
  }

  const {
    boardTop,
    boardBottom,
    ballDiameter,
    tubeWidth,
    tubeHeight,
    liftClearance,
    rowGap,
  } = dims;

  const totalBlockH =
    numRows === 1
      ? liftClearance + tubeHeight
      : liftClearance + tubeHeight * 2 + rowGap;

  const verticalSlack = Math.max(0, boardBottom - boardTop - totalBlockH);
  const startTopY = boardTop + verticalSlack * 0.5 + liftClearance;

  const tubes: TubeGeometry[] = [];
  let minHorizontalGap = Infinity;
  let minEffectiveHitWidth = Infinity;

  const boardLeft = (viewportWidth - safeWidth) / 2;
  const boardRight = boardLeft + safeWidth;

  for (let r = 0; r < numRows; r++) {
    const rowIndices = rows[r];
    const cols = rowIndices.length;

    // Distribute horizontally: if cols <= 7 spread nicely within safeWidth, capped gap so tubes stay cohesive
    const naturalGap =
      cols > 1
        ? Math.min(
            ballDiameter * (cols <= 4 ? 0.95 : 0.68),
            Math.max(ballDiameter * 0.17, (safeWidth - cols * tubeWidth) / (cols - 1))
          )
        : 0;

    if (cols > 1) {
      minHorizontalGap = Math.min(minHorizontalGap, naturalGap);
    }

    const rowTotalW = cols * tubeWidth + Math.max(0, cols - 1) * naturalGap;
    const rowStartX = (viewportWidth - rowTotalW) / 2 + tubeWidth / 2;

    const rowTubeTopY = startTopY + r * (tubeHeight + rowGap);

    for (let c = 0; c < cols; c++) {
      const idx = rowIndices[c];
      const cap = tubeCapacities[idx];
      const individualH = ballDiameter * (cap * 1.04 + 0.35);
      // Align bottom of tubes in the same row
      const bottomY = rowTubeTopY + tubeHeight;
      const topY = bottomY - individualH;
      const cx = rowStartX + c * (tubeWidth + naturalGap);
      const cy = (topY + bottomY) / 2;

      // Expand touch hitbox to midpoints between adjacent tubes (minimum >= 36.8 CSS px, target >= 44px)
      const halfGap = cols > 1 ? naturalGap / 2 : 16;
      const extraHitHalf = Math.max(halfGap, (44 - tubeWidth) / 2, 4);
      const clampedExtra = cols > 1 ? Math.min(extraHitHalf, halfGap + 0.5) : extraHitHalf;

      const hitLeft = cx - tubeWidth / 2 - clampedExtra;
      const hitRight = cx + tubeWidth / 2 + clampedExtra;
      const hitTop = topY - liftClearance * 0.85;
      const hitBottom = bottomY + Math.min(14, rowGap * 0.2);

      minEffectiveHitWidth = Math.min(minEffectiveHitWidth, hitRight - hitLeft);

      tubes.push({
        index: idx,
        row: r,
        col: c,
        x: cx,
        y: cy,
        width: tubeWidth,
        height: individualH,
        hitLeft,
        hitRight,
        hitTop,
        hitBottom,
        ballDiameter,
        ballSpace: ballDiameter * 0.04,
        liftY: topY - ballDiameter * 0.68,
        topY,
        bottomY,
        capacity: cap,
      });
    }
  }

  // Sort back by tube index
  tubes.sort((a, b) => a.index - b.index);

  return {
    viewportWidth,
    viewportHeight,
    uiScale,
    isPadLayout,
    topBarHeight,
    bottomReserveHeight,
    toolbarHeight,
    boardTop,
    boardBottom,
    boardLeft,
    boardRight,
    ballDiameter,
    tubeWidth,
    tubeHeight,
    minHorizontalGap: minHorizontalGap === Infinity ? 0 : minHorizontalGap,
    liftClearance,
    effectiveHitWidth: minEffectiveHitWidth === Infinity ? tubeWidth : minEffectiveHitWidth,
    extremeFallbackApplied,
    tubes,
  };
}

/**
 * Compute center Y of a ball at slotIndex (0 = bottom) inside a tube.
 */
export function getBallSlotY(tube: TubeGeometry, slotIndex: number): number {
  const bottomPad = tube.ballDiameter * 0.16;
  const step = tube.ballDiameter + tube.ballSpace;
  return tube.bottomY - bottomPad - tube.ballDiameter * 0.5 - slotIndex * step;
}

// V2 bold white 2D vector icons for the lilac squircle tool / top-bar buttons.
// Inline SVG data URIs: zero network, works from file:// and HTTP alike.

const shapes: Record<string, string> = {
  // curved back arrow
  icon_undo: '<path d="M22 20 L10 31 L22 42"/><path d="M11 31 H38 a14 14 0 0 1 0 28 H26"/>',
  // two crossing arrows
  icon_shuffle:
    '<path d="M8 20 H18 C30 20 32 44 44 44 H54"/><path d="M47 37 L54 44 L47 51"/><path d="M8 44 H18 C22 44 25 41 27 37"/><path d="M35 27 C37 23 40 20 44 20 H54"/><path d="M47 13 L54 20 L47 27"/>',
  // tube outline + plus
  icon_addtube: '<path d="M16 10 V44 a8 8 0 0 0 16 0 V10"/><path d="M12 10 H36"/><path d="M48 26 V46 M38 36 H58"/>',
  // circular restart arrow
  icon_restart: '<path d="M48 22 A19 19 0 1 0 51 38"/><path d="M50 9 V23 H36"/>',
  // gear
  icon_settings:
    '<circle cx="32" cy="32" r="9"/><path d="M32 6 V13 M32 51 V58 M6 32 H13 M51 32 H58 M13.6 13.6 L18.6 18.6 M45.4 45.4 L50.4 50.4 M13.6 50.4 L18.6 45.4 M45.4 18.6 L50.4 13.6"/><circle cx="32" cy="32" r="18"/>',
};

function svg(body: string): string {
  const g = (stroke: string, dy: number) =>
    `<g transform="translate(0 ${dy})" fill="none" stroke="${stroke}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${g('#3B2F9E', 2.5)}${g('#FFFFFF', 0)}</svg>`;
}

export const VECTOR_ICONS: Record<string, string> = Object.fromEntries(
  Object.entries(shapes).map(([k, b]) => [k, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg(b))}`]),
);

// DT-STYLE-02 — Card flow style theme. The pastel card look is painted from
// these constants: a thick warm mat around a near-white warm panel (the
// frame), plus the accent colours the sample infographic uses for the parts
// the style token table cannot express per-node (divider tan, meter tracks,
// call squares, takeaway icons). Node faces still come from
// ICON_STYLES.card via resolveFace.

export const CARD_FRAME = {
  mat: '#e7e1d6',
  panel: '#faf8f3',
  frameRadius: 30,
  panelRadius: 18,
  padding: 14,
} as const;

export const CARD_INK = {
  /** Titles and labels on the bare panel. */
  dark: '#26241f',
  /** Muted mono subtitles and edge labels. */
  muted: '#57534e',
  /** Footer citation and axis labels. */
  faint: '#8b8578',
} as const;

export const CARD_ACCENT = {
  /** Vertical divider line between the columns, with dots at both ends. */
  divider: '#c8a878',
  /** Yes / positive arrow (sage). */
  yes: '#8fae6b',
  /** No / negative arrow (coral). */
  no: '#d96c5f',
  /** Olive return path. */
  olive: '#8a9a4b',
  /** "adds a step" arrow (lavender). */
  add: '#a78bfa',
  /** Call squares: filled lavender, outlined grey-lavender. */
  callFilled: '#a78bfa',
  callOutline: '#d8d2e8',
  /** Meter track. */
  track: '#eae4d9',
  coral: '#e2725b',
  sage: '#94b37b',
  /** Takeaway icons. */
  good: '#15803d',
  bad: '#db2777',
} as const;

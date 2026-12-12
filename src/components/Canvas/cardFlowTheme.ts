// DT-STYLE-02 — Card flow style theme. The pastel card look is painted from
// these constants: a thick warm mat around a near-white warm panel (the
// frame), plus the accent colours the sample infographic uses for the parts
// the style token table cannot express per-node (divider tan, meter tracks,
// call squares, takeaway icons). Node faces still come from
// ICON_STYLES.card via resolveFace.

export const CARD_FRAME = {
  mat: '#efeee8',
  panel: '#fbfcf9',
  frameRadius: 32,
  panelRadius: 22,
  padding: 32,
} as const;

/** Poster size of the signed sample card, mat included. */
export const CARD_POSTER = { width: 917, height: 1234 } as const;

export const CARD_INK = {
  dark: '#2d3530',
  muted: '#80807e',
  faint: '#9f9f9d',
} as const;

export const CARD_ACCENT = {
  /** Vertical divider line between the columns, with dots at both ends. */
  divider: '#bfa190',
  /** Yes / positive arrow (sage). */
  yes: '#8ba57c',
  no: '#c46b5c',
  /** Olive return path. */
  olive: '#8a9a4b',
  add: '#9589bc',
  callFilled: '#af9ed4',
  callOutline: '#d8d2e8',
  /** Meter track. */
  track: '#eae4d9',
  coral: '#cb7c70',
  sage: '#94b37b',
  /** Takeaway icons. */
  good: '#15803d',
  bad: '#db2777',
} as const;

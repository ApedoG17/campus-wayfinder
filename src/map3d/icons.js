// Place icons for the 3D view's labels: one white glyph per category, drawn
// on an 18 px coloured circle by labels.js. Simple single-path SVGs on a
// 24 x 24 grid (evenodd, so inner shapes cut out); no emoji, no letters.

const glyph = (d) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" fill="#fff" fill-rule="evenodd" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`;

export const ICONS = {
  // Graduation cap.
  academic: {
    bg: '#8D5A2B',
    svg: glyph('M12 3 1 9l11 6 9-4.9V17h2V9L12 3ZM5 13.2V17c0 1.8 3.1 3.5 7 3.5s7-1.7 7-3.5v-3.8L12 17l-7-3.8Z'),
  },
  // Columned bank front: pediment, three columns, base.
  bank: {
    bg: '#1A73E8',
    svg: glyph('M12 2 2 7.5V10h20V7.5L12 2ZM4 11.5h3v6.5H4v-6.5Zm6.5 0h3v6.5h-3v-6.5Zm6.5 0h3v6.5h-3v-6.5ZM2 19.5h20V22H2v-2.5Z'),
  },
  // Fork and knife.
  eatery: {
    bg: '#E8710A',
    svg: glyph('M4 2h1.6v6H7V2h1.6v6H10V2h1.6v7a3 3 0 0 1-2.2 2.9V22H6.6V11.9A3 3 0 0 1 4.4 9V2ZM15 7c0-2.8 1.8-5 4.5-5H20v20h-2.6v-8H15V7Z'),
  },
  // Open book.
  library: {
    bg: '#7B61FF',
    svg: glyph('M2 5c3.3-1.3 6.6-1 9 1v14c-2.4-1.7-5.7-2-9-.9V5Zm20 0c-3.3-1.3-6.6-1-9 1v14c2.4-1.7 5.7-2 9-.9V5Z'),
  },
  // Medical cross.
  health: {
    bg: '#D93025',
    svg: glyph('M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5V3Z'),
  },
  // Bed (residence hall).
  hall: {
    bg: '#188038',
    svg: glyph('M2 5h2.5v8H22v6h-2.5v-2.5h-15V19H2V5Zm5.5 2.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM11 8h7.5a3.5 3.5 0 0 1 3.5 3.5V12H11V8Z'),
  },
  // Bus front with windscreen and lights cut out.
  transport: {
    bg: '#0097A7',
    svg: glyph('M5 4.5A2.5 2.5 0 0 1 7.5 2h9A2.5 2.5 0 0 1 19 4.5V18h-1.5v3h-3v-3h-5v3h-3v-3H5V4.5ZM7 5v6h10V5H7Zm1.5 8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z'),
  },
  // Place of worship: a spired building with an arched door (no one faith's symbol).
  religious: {
    bg: '#8D6E63',
    svg: glyph('M12 1.5 14 5v2.2l6 4.3V22h-5.5v-4.5a2.5 2.5 0 0 0-5 0V22H4V11.5l6-4.3V5l2-3.5Z'),
  },
  // Trophy.
  sports: {
    bg: '#F29900',
    svg: glyph('M6 2h12v2h4v3a5 5 0 0 1-4.5 5A6 6 0 0 1 13.2 15v3H17v3H7v-3h3.8v-3A6 6 0 0 1 6.5 12 5 5 0 0 1 2 7V4h4V2ZM4.2 6v1a2.8 2.8 0 0 0 1.9 2.7L6 6H4.2Zm15.6 0H18l-.1 3.7A2.8 2.8 0 0 0 19.8 7V6Z'),
  },
  // Briefcase.
  admin: {
    bg: '#546E7A',
    svg: glyph('M9 2.5h6A2 2 0 0 1 17 4.5V6h3a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3V4.5a2 2 0 0 1 2-2Zm.2 2V6h5.6V4.5H9.2Z'),
  },
};

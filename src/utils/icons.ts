const svg = (body: string, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${size <= 14 ? "2.1" : "1.85"}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
  // Navigation & App chrome
  // Same drawing as src-tauri/icons/icon-small.svg, with its own colours in both themes
  minervaMark: (size = 22) =>
    `<svg viewBox="0 0 64 64" width="${size}" height="${size}" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="59" height="59" rx="12" fill="#FFFFFF" stroke="#37352F" stroke-width="5"/>
      <path d="M16.5 48.5V24L32 39L47.5 24V48.5" stroke="#37352F" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="32" cy="19" r="6.5" fill="#CB4039"/>
    </svg>`,
  notes: (s = 20) =>
    svg(
      `<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>`,
      s
    ),
  calendar: (s = 20) =>
    svg(
      `<rect x="3" y="4" width="18" height="18" rx="2.5"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>`,
      s
    ),
  search: (s = 16) =>
    svg(`<circle cx="11" cy="11" r="7.5"/><line x1="20" y1="20" x2="16.5" y2="16.5"/>`, s),
  sunMoon: (s = 18) =>
    svg(
      `<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>`,
      s
    ),
  settings: (s = 18) =>
    svg(
      `<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>`,
      s
    ),
  plus: (s = 15) => svg(`<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>`, s),
  panelLeft: (s = 16) =>
    svg(`<rect x="3" y="3" width="18" height="18" rx="2.5"/><line x1="9" y1="3" x2="9" y2="21"/>`, s),
  maximizeFocus: (s = 16) =>
    svg(
      `<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>`,
      s
    ),
  chevronDown: (s = 13) => svg(`<polyline points="6 9 12 15 18 9"/>`, s),
  chevronLeft: (s = 16) => svg(`<polyline points="15 18 9 12 15 6"/>`, s),
  chevronRight: (s = 16) => svg(`<polyline points="9 18 15 12 9 6"/>`, s),
  check: (s = 14) => svg(`<polyline points="20 6 9 17 4 12"/>`, s),
  close: (s = 15) => svg(`<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>`, s),

  // Editor Topbar
  pin: (s = 16) =>
    svg(
      `<line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/>`,
      s
    ),
  download: (s = 16) =>
    svg(
      `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>`,
      s
    ),
  trash: (s = 16) =>
    svg(
      `<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>`,
      s
    ),
  bell: (s = 15) =>
    svg(
      `<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>`,
      s
    ),

  // Editor Formatting Toolbar
  undo: (s = 15) => svg(`<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>`, s),
  redo: (s = 15) => svg(`<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13"/>`, s),
  bold: (s = 15) => svg(`<path d="M6 4h8a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z"/><path d="M6 12h9a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z"/>`, s),
  italic: (s = 15) => svg(`<line x1="19" y1="4" x2="10" y2="4"/><line x1="14" y1="20" x2="5" y2="20"/><line x1="15" y1="4" x2="9" y2="20"/>`, s),
  underline: (s = 15) => svg(`<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" y1="20" x2="20" y2="20"/>`, s),
  strike: (s = 15) => svg(`<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" y1="12" x2="20" y2="12"/>`, s),
  code: (s = 15) => svg(`<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>`, s),
  highlighter: (s = 15) =>
    svg(`<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>`, s),
  alignLeft: (s = 15) =>
    svg(`<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/>`, s),
  alignCenter: (s = 15) =>
    svg(`<line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>`, s),
  alignRight: (s = 15) =>
    svg(`<line x1="3" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="6" y1="18" x2="21" y2="18"/>`, s),
  alignJustify: (s = 15) =>
    svg(`<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>`, s),
  lineHeight: (s = 15) =>
    svg(
      `<path d="M6 4v16"/><polyline points="3 7 6 4 9 7"/><polyline points="3 17 6 20 9 17"/><line x1="13" y1="6" x2="21" y2="6"/><line x1="13" y1="12" x2="21" y2="12"/><line x1="13" y1="18" x2="21" y2="18"/>`,
      s
    ),
  bulletList: (s = 15) =>
    svg(
      `<line x1="9" y1="6" x2="20" y2="6"/><line x1="9" y1="12" x2="20" y2="12"/><line x1="9" y1="18" x2="20" y2="18"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/>`,
      s
    ),
  orderedList: (s = 15) =>
    svg(
      `<line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>`,
      s
    ),
  taskList: (s = 15) =>
    svg(
      `<rect x="3" y="5" width="6" height="6" rx="1"/><path d="m3 17 2 2 4-4"/><line x1="13" y1="8" x2="21" y2="8"/><line x1="13" y1="17" x2="21" y2="17"/>`,
      s
    ),
  indent: (s = 15) =>
    svg(
      `<polyline points="3 8 7 12 3 16"/><line x1="21" y1="6" x2="11" y2="6"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="18" x2="11" y2="18"/>`,
      s
    ),
  outdent: (s = 15) =>
    svg(
      `<polyline points="7 8 3 12 7 16"/><line x1="21" y1="6" x2="11" y2="6"/><line x1="21" y1="12" x2="11" y2="12"/><line x1="21" y1="18" x2="11" y2="18"/>`,
      s
    ),
  quote: (s = 15) =>
    svg(
      `<path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/>`,
      s
    ),
  hr: (s = 15) => svg(`<line x1="3" y1="12" x2="21" y2="12"/>`, s),
  link: (s = 15) =>
    svg(
      `<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>`,
      s
    ),
  table: (s = 15) =>
    svg(
      `<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/>`,
      s
    ),
  image: (s = 15) =>
    svg(
      `<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>`,
      s
    ),
  clearFormat: (s = 15) =>
    svg(`<path d="M4 7V4h16v3"/><path d="M5 20h6"/><path d="M13 4 8 20"/><line x1="16" y1="15" x2="21" y2="20"/><line x1="21" y1="15" x2="16" y2="20"/>`, s),

  // v2.1+ Editor & Export Icons
  outline: (s = 15) =>
    svg(`<line x1="4" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="20" y2="12"/><line x1="8" y1="18" x2="17" y2="18"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/>`, s),
  history: (s = 15) =>
    svg(`<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><polyline points="12 7 12 12 15.5 14"/>`, s),
  templates: (s = 15) =>
    svg(`<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/>`, s),
  upload: (s = 15) =>
    svg(`<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>`, s),
  formatPainter: (s = 15) =>
    svg(`<rect x="3" y="3" width="14" height="6" rx="1.5"/><path d="M17 6h2a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-7v3"/><rect x="10.5" y="14" width="3" height="7" rx="1"/>`, s),
  superscript: (s = 15) =>
    svg(`<path d="m4 19 8-8"/><path d="m12 19-8-8"/><path d="M17 5h2a1.5 1.5 0 0 1 0 3h-1.5a1.5 1.5 0 0 0 0 3H20"/>`, s),
  subscript: (s = 15) =>
    svg(`<path d="m4 5 8 8"/><path d="m12 5-8 8"/><path d="M17 14h2a1.5 1.5 0 0 1 0 3h-1.5a1.5 1.5 0 0 0 0 3H20"/>`, s),
  codeBlock: (s = 15) =>
    svg(`<rect x="3" y="4" width="18" height="16" rx="2"/><polyline points="9 9 6 12 9 15"/><polyline points="15 9 18 12 15 15"/><line x1="13" y1="8" x2="11" y2="16"/>`, s),
  caseChange: (s = 15) =>
    svg(`<path d="m3 16 4-10 4 10"/><line x1="4.5" y1="13" x2="9.5" y2="13"/><path d="M15 11.5a2.5 2.5 0 1 1 5 0V16"/><path d="M20 13.5a2.5 2.5 0 1 0 0 2.5"/>`, s),
  paraSpacing: (s = 15) =>
    svg(`<path d="M5 4v16"/><polyline points="3 6 5 4 7 6"/><polyline points="3 18 5 20 7 18"/><rect x="11" y="5" width="9" height="4" rx="1"/><rect x="11" y="15" width="9" height="4" rx="1"/>`, s),
  tag: (s = 14) =>
    svg(`<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>`, s),
  pageWidth: (s = 14) =>
    svg(`<polyline points="7 8 3 12 7 16"/><polyline points="17 8 21 12 17 16"/><line x1="3" y1="12" x2="21" y2="12"/>`, s),
  folderOpen: (s = 15) =>
    svg(`<path d="M2 19V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/>`, s),
  calendarPlus: (s = 14) =>
    svg(`<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="13" x2="12" y2="18"/><line x1="9.5" y1="15.5" x2="14.5" y2="15.5"/>`, s),
  searchAll: (s = 16) =>
    svg(`<path d="M4 5h16M4 10h6M4 15h5"/><circle cx="15.5" cy="14.5" r="4"/><path d="m21 20-2.6-2.6"/>`, s),
  chevronsRight: (s = 16) => svg(`<path d="m7 6 6 6-6 6M13 6l6 6-6 6"/>`, s),
  sparkles: (s = 14) =>
    svg(`<path d="m12 3-1.9 5.1L5 10l5.1 1.9L12 17l1.9-5.1L19 10l-5.1-1.9Z"/>`, s),
  zipBox: (s = 15) =>
    svg(`<path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/>`, s),

  // Usability & consistency icons
  moon: (s = 17) =>
    svg(`<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`, s),
  moreHorizontal: (s = 15) =>
    svg(`<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/>`, s),
  helpCircle: (s = 17) =>
    svg(`<circle cx="12" cy="12" r="9.5"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>`, s),
  edit: (s = 14) =>
    svg(`<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>`, s),
  copy: (s = 14) =>
    svg(`<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`, s),
  chevronUp: (s = 14) => svg(`<polyline points="18 15 12 9 6 15"/>`, s),
  repeat: (s = 12) =>
    svg(`<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>`, s),
  checkCircle: (s = 15) =>
    svg(`<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>`, s),
  fileText: (s = 15) =>
    svg(`<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>`, s),
  lock: (s = 15) =>
    svg(`<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>`, s),
  unlock: (s = 15) =>
    svg(`<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/>`, s),
  terminal: (s = 15) =>
    svg(`<rect x="3" y="4" width="18" height="16" rx="2"/><polyline points="7 10 10 12.5 7 15"/><line x1="12" y1="15" x2="17" y2="15"/>`, s),
  wrapText: (s = 15) =>
    svg(`<line x1="3" y1="6" x2="21" y2="6"/><path d="M3 12h15a3 3 0 0 1 0 6h-4"/><polyline points="16 16 14 18 16 20"/><line x1="3" y1="18" x2="10" y2="18"/>`, s),
  pilcrow: (s = 15) =>
    svg(`<path d="M13 4v16"/><path d="M17 4v16"/><path d="M19 4H9.5a4.5 4.5 0 0 0 0 9H13"/>`, s),
  arrowUp: (s = 14) =>
    svg(`<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>`, s),
  arrowDown: (s = 14) =>
    svg(`<line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>`, s),
  sortAsc: (s = 14) =>
    svg(`<path d="m3 8 4-4 4 4"/><path d="M7 4v16"/><path d="M14 10h7"/><path d="M14 14h5"/><path d="M14 18h3"/>`, s),
  clipboardPlain: (s = 14) =>
    svg(`<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><line x1="9" y1="12" x2="15" y2="12"/><line x1="9" y1="16" x2="13" y2="16"/>`, s),
  switchMode: (s = 14) =>
    svg(`<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>`, s),
  messageSquare: (s = 15) =>
    svg(`<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>`, s),
  columns: (s = 15) =>
    svg(`<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/>`, s),
  info: (s = 15) =>
    svg(`<circle cx="12" cy="12" r="9.5"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>`, s),
  pageBreak: (s = 15) =>
    svg(`<path d="M4 7V4h16v3"/><path d="M4 17v3h16v-3"/><line x1="3" y1="12" x2="7" y2="12"/><line x1="10" y1="12" x2="14" y2="12"/><line x1="17" y1="12" x2="21" y2="12"/>`, s),
  chevronRightSm: (s = 13) => svg(`<polyline points="9 18 15 12 9 6"/>`, s),
  diff: (s = 15) =>
    svg(`<path d="M12 3v14"/><path d="M5 10h14"/><path d="M5 21h14"/>`, s),
  mergeCells: (s = 14) =>
    svg(`<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 12h8"/><polyline points="11 9 8 12 11 15"/><polyline points="13 9 16 12 13 15"/>`, s),
  splitCell: (s = 14) =>
    svg(`<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="12" y1="4" x2="12" y2="20"/>`, s),
  shieldLock: (s = 15) =>
    svg(`<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><rect x="9" y="11" width="6" height="5" rx="1"/><path d="M10.5 11V9.5a1.5 1.5 0 0 1 3 0V11"/>`, s),
  paperclip: (s = 15) =>
    svg(`<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>`, s),
  filter: (s = 14) =>
    svg(`<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>`, s),
};

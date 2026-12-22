const paths = {
  capture: 'M3 9V5a2 2 0 0 1 2-2h4m6 0h4a2 2 0 0 1 2 2v4m0 6v4a2 2 0 0 1-2 2h-4m-6 0H5a2 2 0 0 1-2-2v-4',
  Home: 'm3 10 9-7.5 9 7.5v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z',
  Projects: 'M2 8V6a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8zm0 2h20',
  Skills: 'M3 4h6a4 4 0 0 1 3 2 4 4 0 0 1 3-2h6v15h-6a4 4 0 0 0-3 2 4 4 0 0 0-3-2H3zM12 6v15',
  Plugins:
    'M9 4a3 3 0 0 1 6 0v1h3a1 1 0 0 1 1 1v4h1a3 3 0 0 1 0 6h-1v4a1 1 0 0 1-1 1h-4v-1a3 3 0 0 0-6 0v1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5z',
  Upgrade: 'm3 14 9-9 9 9m-15 5 6-6 6 6',
  Settings:
    'M10 2.5h4l.7 2.4 2 .9 2.3-1.2 2.5 3.6-1.8 1.7.2 2.4 2 1.5-1.8 4-2.5-.6-1.8 1.5-.2 2.6H8.5l-.2-2.6-1.8-1.5-2.5.6-1.9-4 2-1.5.2-2.4-1.8-1.7L5 4.6l2.3 1.2 2-.9z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  person: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1',
  mouse: 'M5 10V9a7 7 0 1 1 14 0v6a7 7 0 0 1-14 0v-5h14M12 2v8',
  external: 'M5 19 19 5M7 5h12v12',
  next: 'm9 5 7 7-7 7',
  back: 'm15 5-7 7 7 7',
  refresh: 'M20 9a8.4 8.4 0 1 0 .1 6M20 3v6h-6',
  keyboard:
    'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8',
  browser:
    'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM2 9h20M6 6.5h.1M9 6.5h.1',
  account: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM2 10h20M6 15h4',
  code: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  history: 'M3 11a9 9 0 1 1 1 6M3 5v6h6m3-4v6l4 2',
  check: 'm4 12 5 5L20 6',
}
export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
      {name === 'mouse' && <path d="M6 9q0-5 5-6v6" fill="currentColor" />}
    </svg>
  )
}
export function Mark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <rect
        x="3"
        y="3"
        width="17"
        height="17"
        rx="2"
        fill="none"
        stroke="var(--pink)"
        strokeWidth="2"
        strokeDasharray="2 3"
        strokeLinecap="round"
      />
      <path d="m15 14 8 3-3 1.5-1.5 4z" fill="var(--pink)" />
    </svg>
  )
}

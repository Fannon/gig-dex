const paths = {
  add: "M12 5v14M5 12h14",
  remove: "M5 12h14",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  songs:
    "M9 18V5l12-2v13M9 9l12-2M9 18c0 1.1-1.3 2-3 2s-3-.9-3-2 1.3-2 3-2 3 .9 3 2ZM21 16c0 1.1-1.3 2-3 2s-3-.9-3-2 1.3-2 3-2 3 .9 3 2Z",
  setlists: "M8 5h12M8 12h12M8 19h12M4 5h.01M4 12h.01M4 19h.01",
  setlistAdd: "M8 5h12M8 12h7M8 19h4M4 5h.01M4 12h.01M4 19h.01M15 17h8m-4-4v8",
  setlistRemove: "M8 5h12M8 12h7M8 19h4M4 5h.01M4 12h.01M4 19h.01M15 17h8",
  fullscreen: "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5",
  exitFullscreen: "M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5",
  settings:
    "M10 3h4l.5 2.4 1.6.9 2.3-.8 2 3.5-1.8 1.6v1.8l1.8 1.6-2 3.5-2.3-.8-1.6.9L14 20h-4l-.5-2.4-1.6-.9-2.3.8-2-3.5 1.8-1.6v-1.8L3.6 9l2-3.5 2.3.8 1.6-.9L10 3Zm2 5.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  edit: "M15 5l4 4M4 20l4-1L20 7a3 3 0 0 0-4-4L5 15z",
  perform: "M8 4l12 8-12 8z",
  pause: "M7 5h4v14H7zm6 0h4v14h-4z",
  delete: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
  cancel: "M6 6l12 12M6 18L18 6",
  save: "M4 12l5 5L20 6",
  search: "M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  display: "M4 7h7M15 7h5M4 17h3M11 17h9M11 4v6M7 14v6",
  sync: "M20 11a8.1 8.1 0 0 0-15.5-2M4 4v5h5M4 13a8.1 8.1 0 0 0 15.5 2M20 20v-5h-5",
  update: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4",
  print: "M6 9V3h12v6M6 17H4v-6h16v6h-2M8 14h8v7H8z",
  copy: "M8 8h12v12H8zM4 16V4h12",
  open: "M7 17L17 7M9 7h8v8",
  arrowUp: "M12 19V5m-6 6 6-6 6 6",
  arrowDown: "M12 5v14m-6-6 6 6 6-6",
  chevronLeft: "M15 18l-6-6 6-6",
  chevronRight: "M9 18l6-6-6-6",
  grid: "M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  info: "M12 11v6M12 7h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
};
export function ActionIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

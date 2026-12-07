const key = 'asa-theme-mode';
const modes = ['dark', 'light', 'system'];

export function setAppearance(mode) {
  document.documentElement.dataset.appearance = mode;
  try { localStorage.setItem(key, mode); } catch { /* The current page still applies the mode. */ }
}

let appearance = 'dark';
try {
  const saved = localStorage.getItem(key);
  if (modes.includes(saved)) appearance = saved;
} catch { /* Storage may be unavailable on a private page. */ }
document.documentElement.dataset.appearance = appearance;

const tabs = document.getElementById('search-tabs');
const dock = tabs.closest('footer');
const workspace = document.getElementById('workspace');
const searchPage = document.getElementById('search-page');
const main = document.querySelector('main');
const scrollKeys = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
let last = Math.max(0, window.scrollY), travel = 0, inputUntil = 0;

function reveal() {
  delete dock.dataset.tucked;
  travel = 0;
}

function markUserScroll() {
  inputUntil = performance.now() + 650;
}

window.addEventListener('wheel', markUserScroll, {passive:true});
window.addEventListener('touchmove', markUserScroll, {passive:true});
document.addEventListener('keydown', event => {
  if (scrollKeys.has(event.key) && !event.defaultPrevented &&
      !event.target.closest?.('input,select,textarea,[contenteditable],button,[role="tab"]')) {
    markUserScroll();
  }
});

window.addEventListener('scroll', () => {
  const top = Math.max(0, window.scrollY), delta = top - last;
  last = top;
  const root = document.documentElement;
  const nearEnd = root.scrollHeight - root.clientHeight - top <= 12;
  if (tabs.hidden || searchPage.hidden || workspace.hidden || !workspace.getClientRects().length ||
      top <= 14 || nearEnd || dock.contains(document.activeElement)) {
    reveal();
    return;
  }
  if (!delta || performance.now() > inputUntil) return;
  markUserScroll();
  travel = Math.sign(travel) === Math.sign(delta) ? travel + delta : delta;
  if (travel >= 28) dock.dataset.tucked = '';
  if (travel <= -14) reveal();
}, {passive:true});

function resetNavigation() {
  inputUntil = 0;
  reveal();
}

dock.addEventListener('focusin', reveal);
dock.addEventListener('click', resetNavigation);
main.addEventListener('click', resetNavigation);
main.addEventListener('change', resetNavigation);
main.addEventListener('submit', resetNavigation);
const visibilityChanges = new MutationObserver(resetNavigation);
for (const element of [tabs, workspace, searchPage]) {
  visibilityChanges.observe(element, {attributes:true, attributeFilter:['hidden']});
}

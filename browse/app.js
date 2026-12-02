import {get,loadImage,releaseImage} from './browser.js';
const $ = id => document.getElementById(id);
const node = (tag, label) => Object.assign(document.createElement(tag), { textContent: label });

let data, vehicleIndex = 0, routeIndex, activeDiagram;
let searchRun = 0, diagramRun = 0, partsRun = 0;
let savedCatalogueScroll;
let series = [], page = 0, returnTile, swipe, slideTimer;
const adjacent = new Map();
const browsePositions = new Map();
let category, categoryTileName, subgroupPosition, partsPosition, centerOnOpen = false;

function pagePosition() {
  return { left:window.scrollX, top:window.scrollY };
}

function restorePage(position) {
  if (position) window.scrollTo({ ...position, behavior:'instant' });
}
const categoryNames = new Map([
  ['Engine', '11 12 13 14 15 16'],
  ['PwrTrain', '21 22 23 24 25 26 27 31 33 34 35 37'],
  ['Body', '42 43 51 52 53 61 91'],
  ['Electrical', '54 55'],
]);

function routesForVehicle() {
  return data.vehicles[vehicleIndex].routes;
}

function groupRoutes(indices, keyFor) {
  const groups = new Map();
  for (const index of indices) {
    const key = keyFor(routesForVehicle()[index]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(index);
  }
  return groups;
}
let savedVehicles = [], savedVehiclesReady = false, editingChassis;
const savedVehicleLimit = 8;

function options(select, entries) {
  select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
}

const searchTabs = [...document.querySelectorAll('[data-search-tab]')];
function selectSearchTab(name, {focus = false} = {}) {
  const selected = searchTabs.find(tab => tab.dataset.searchTab === name);
  if (!selected) return;
  for (const tab of searchTabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !active;
  }
  if (focus) selected.focus();
}
for (const [index, tab] of searchTabs.entries()) {
  tab.addEventListener('click', () => selectSearchTab(tab.dataset.searchTab));
  tab.addEventListener('keydown', event => {
    const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const target = event.key === 'Home' ? searchTabs[0]
      : event.key === 'End' ? searchTabs.at(-1)
      : offset ? searchTabs[(index + offset + searchTabs.length) % searchTabs.length] : null;
    if (!target) return;
    event.preventDefault();
    selectSearchTab(target.dataset.searchTab, {focus:true});
  });
}

// Use the V2.1 saved vehicle record so a Home Screen upgrade keeps the list.
function accessSavedVehicles(change) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('asa-pocket', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('catalogue');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      let tx;
      try {
        tx = db.transaction('catalogue', change ? 'readwrite' : 'readonly');
      } catch (error) {
        db.close();
        reject(error);
        return;
      }
      const store = tx.objectStore('catalogue');
      const request = store.get('savedVehicles');
      let entries, changeError;
      request.onsuccess = () => {
        const stored = request.result;
        entries = Array.isArray(stored) ? stored.filter(entry =>
          typeof entry?.chassis === 'string' && /^[A-Z0-9]{1,10}-[A-Z0-9]{1,7}$/.test(entry.chassis) &&
          typeof entry.nickname === 'string') : [];
        if (!change) return;
        try {
          entries = change(entries);
          store.put(entries, 'savedVehicles');
        } catch (error) {
          changeError = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => { db.close(); resolve(entries); };
      tx.onabort = () => { db.close(); reject(changeError ?? tx.error ?? Error('Storage was interrupted.')); };
    };
  });
}

function updateSaveButton() {
  const button = $('edit-saved-vehicle');
  button.hidden = !savedVehiclesReady;
  button.textContent = savedVehicles.some(entry => entry.chassis === data?.chassis)
    ? 'Edit saved vehicle' : 'Save vehicle';
}

function renderSavedVehicles() {
  const select = $('saved-chassis');
  const selectedChassis = select.value;
  const sorted = [...savedVehicles].sort((a, b) => a.nickname.localeCompare(b.nickname));
  options(select, [
    ['', sorted.length ? `Choose a saved vehicle (${sorted.length}/${savedVehicleLimit})` : 'No saved vehicles yet'],
    ...sorted.map(({ chassis, nickname }) => [chassis, !nickname || nickname === chassis ? chassis : `${nickname} · ${chassis}`]),
  ]);
  select.value = sorted.some(entry => entry.chassis === selectedChassis) ? selectedChassis : '';
  select.disabled = !sorted.length;
  updateSaveButton();
}

function closeVehicleEditor() {
  editingChassis = undefined;
  $('save-vehicle').hidden = true;
  $('edit-saved-vehicle').setAttribute('aria-expanded', 'false');
}

async function changeSavedVehicle(remove) {
  const chassis = editingChassis;
  if (!chassis) return;
  const nickname = (remove ? savedVehicles.find(entry => entry.chassis === chassis)?.nickname
    : $('vehicle-name').value.trim()) || chassis;
  const controls = [...$('save-vehicle').elements];
  controls.forEach(control => { control.disabled = true; });
  try {
    savedVehicles = await accessSavedVehicles(entries => {
      const remaining = entries.filter(entry => entry.chassis !== chassis);
      if (remove) return remaining;
      if (remaining.length >= savedVehicleLimit) {
        throw Error('You can save up to eight vehicles. Remove one before adding another.');
      }
      return [...remaining, { chassis, nickname }];
    });
    renderSavedVehicles();
    if (editingChassis === chassis) {
      closeVehicleEditor();
      $('edit-saved-vehicle').focus();
    }
    $('saved-status').textContent = remove ? `Removed ${nickname}.` : `Saved ${nickname}.`;
  } catch (error) {
    $('saved-status').textContent = error.message || 'Could not update saved vehicles.';
  } finally {
    controls.forEach(control => { control.disabled = false; });
  }
}

$('saved-chassis').addEventListener('change', event => {
  const select = event.currentTarget;
  const chassis = select.value;
  if (!chassis) return;
  select.blur();
  $('chassis').value = chassis;
  findChassis(chassis, {fromSavedVehicle:true});
});
$('edit-saved-vehicle').addEventListener('click', () => {
  const form = $('save-vehicle');
  if (!form.hidden) { closeVehicleEditor(); return; }
  if (form.elements[0].disabled) return;
  editingChassis = data.chassis;
  const entry = savedVehicles.find(vehicle => vehicle.chassis === editingChassis);
  $('vehicle-name').value = entry?.nickname || editingChassis;
  $('remove-saved-vehicle').hidden = !entry;
  $('saved-status').textContent = '';
  form.hidden = false;
  $('edit-saved-vehicle').setAttribute('aria-expanded', 'true');
  $('vehicle-name').focus();
  $('vehicle-name').select();
});
$('cancel-save-vehicle').addEventListener('click', () => {
  closeVehicleEditor();
  $('edit-saved-vehicle').focus();
});
$('save-vehicle').addEventListener('submit', event => {
  event.preventDefault();
  changeSavedVehicle(false);
});
$('remove-saved-vehicle').addEventListener('click', () => changeSavedVehicle(true));
accessSavedVehicles().then(entries => {
  savedVehicles = entries;
  savedVehiclesReady = true;
  renderSavedVehicles();
}).catch(() => {
  options($('saved-chassis'), [['', 'Saved vehicles unavailable']]);
  $('saved-status').textContent = 'Could not open saved vehicle storage on this device.';
});

function resetDiagram() {
  diagramRun++; partsRun++;
  clearTimeout(savedCatalogueScroll);
  clearTimeout(slideTimer);
  slideTimer = undefined;
  swipe = undefined;
  $('diagram-viewer').classList.remove('sliding');
  positionSlide(0);
  routeIndex = undefined; activeDiagram = undefined;
  $('diagram-viewer').closest('.drawing').style.minHeight = '';
  for (const id of ['diagram-viewer', 'callout', 'callout-label']) $(id).hidden = true;
  $('parts-dialog').close();
  adjacent.clear();
  releaseImage($('diagram'));
  for (const id of ['preview-previous', 'preview-next']) {
    $(id).hidden = true;
    releaseImage($(id));
  }
  $('overlays').replaceChildren();
}

function showVehicle({fromSavedVehicle = false} = {}) {
  browsePositions.clear();
  categoryTileName = undefined;
  subgroupPosition = undefined;
  vehicleIndex = Number($('vehicle').value);
  const v = data.vehicles[vehicleIndex];
  $('summary').textContent = [v.model, v.specification.classification, v.catalogue, 'Disc ' + v.disc].filter(Boolean).join(' · ');
  $('workspace').hidden = !v.routes.length;
  $('status').textContent = v.routes.length ? ''
    : v.catalogue ? 'No diagram routes matched the experimental browse rules.' : 'A unique catalogue could not be selected for this vehicle.';
  showCategories({fromSavedVehicle});
}

const thumbnailObserver = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue;
    thumbnailObserver.unobserve(target);
    const img = target.querySelector('img');
    loadImage(img, img.dataset.illustration, () => img.isConnected)
      .then(() => { if (img.isConnected) img.hidden = false; })
      .catch(() => {});
  }
});

function clearTiles() {
  returnTile = undefined;
  $('browse-tiles').closest('.browse').style.removeProperty('--browse-room');
  for (const img of $('browse-tiles').querySelectorAll('img')) {
    thumbnailObserver.unobserve(img.parentElement);
    releaseImage(img);
  }
  $('browse-tiles').replaceChildren();
}

function addTile(label, detail, indices, open) {
  const button = node('button', '');
  button.type = 'button';
  const thumbnail = indices.map(index => routesForVehicle()[index].thumbnail).find(Boolean);
  const preview = node('span', '');
  preview.className = 'tile-preview';
  if (thumbnail) {
    const img = node('img', '');
    img.alt = '';
    img.hidden = true;
    img.dataset.illustration = thumbnail;
    img.addEventListener('error', () => { img.hidden = true; });
    preview.append(img);
    thumbnailObserver.observe(preview);
  }
  button.append(preview, node('strong', label), node('small', detail));
  button.addEventListener('click', () => open(button));
  $('browse-tiles').append(button);
  return button;
}

const subgroupKey = route => route.group + '-' + route.subgroup;

function showCategories({fromSavedVehicle = false} = {}) {
  resetDiagram();
  centerOnOpen = false;
  $('diagram-viewer').closest('.drawing').style.removeProperty('--center-room');
  clearTiles();
  category = undefined;
  $('workspace').querySelector('.browse').hidden = false;
  $('workspace').querySelector('.drawing').hidden = true;
  $('back-to-categories').hidden = true;
  $('browse-title').textContent = 'Browse Catalogue';
  $('browse-model').textContent = data.vehicles[vehicleIndex].model;
  const indices = routesForVehicle().map((_, index) => index);
  const categories = groupRoutes(indices, route =>
    [...categoryNames].find(([, groups]) => groups.split(' ').includes(route.group))?.[0] ?? 'Other');
  for (const name of [...categoryNames.keys(), 'Other']) {
    if (!categories.has(name)) continue;
    const members = categories.get(name);
    const count = groupRoutes(members, subgroupKey).size;
    const tile = addTile(name, count + (count === 1 ? ' subgroup' : ' subgroups'), members, () => {
      browsePositions.set(null, pagePosition());
      categoryTileName = name;
      showSubgroups(name, members);
    });
    tile.dataset.category = name;
  }
  if (!fromSavedVehicle) {
    positionBrowseTiles(browsePositions.get(null));
  } else if (indices.length) {
    const run = diagramRun;
    // The iPhone picker may restore the field's scroll as it dismisses.
    savedCatalogueScroll = setTimeout(() => {
      if (run === diagramRun && !category) positionBrowseTiles(null, {focus:false});
    }, 350);
  }
}

function focusHeading(id) {
  $(id).focus({preventScroll:true});
  $(id).scrollIntoView({block:'start'});
}

function showSubgroups(name, indices) {
  category = name;
  clearTiles();
  $('back-to-categories').hidden = false;
  $('browse-title').textContent = name;
  const subgroups = groupRoutes(indices, subgroupKey);
  for (const [code, members] of [...subgroups].sort(([a], [b]) => a.localeCompare(b))) {
    const route = routesForVehicle()[members[0]];
    const name = route.subgroupName || route.groupName;
    const available = members.filter(index => routesForVehicle()[index].available)
      .sort((a, b) => routesForVehicle()[a].illustration.localeCompare(routesForVehicle()[b].illustration));
    const count = available.length;
    addTile(name ? code + ' · ' + name : code,
      count ? count + (count === 1 ? ' illustration' : ' illustrations') : 'Images unavailable', members, button => {
        if (!count) return;
        returnTile = button;
        subgroupPosition = { ...pagePosition(), tileTop:button.getBoundingClientRect().top };
        series = available;
        centerOnOpen = true;
        $('workspace').querySelector('.browse').hidden = true;
        $('workspace').querySelector('.drawing').hidden = false;
        showDiagram(0);
        focusHeading('diagram-title');
      });
    $('browse-tiles').lastElementChild.disabled = !count;
  }
  positionBrowseTiles(browsePositions.get(name));
}

function positionBrowseTiles(saved, {focus = !saved} = {}) {
  const grid = $('browse-tiles');
  const tiles = grid.children;
  const start = (tiles[1] ?? tiles[0])?.getBoundingClientRect();
  const end = (tiles[2] ?? tiles[1] ?? tiles[0])?.getBoundingClientRect();
  if (!start || !end) return;
  if (focus) $('browse-title').focus({preventScroll:true});
  const height = window.visualViewport?.height ?? window.innerHeight;
  const center = (Math.min(start.top, end.top) + Math.max(start.bottom, end.bottom)) / 2;
  const centered = {left:window.scrollX, top:window.scrollY + center - height / 2};
  const maxTop = document.documentElement.scrollHeight - window.innerHeight;
  const extra = Math.max(0, Math.ceil(centered.top - maxTop));
  grid.closest('.browse').style.setProperty('--browse-room', extra + 'px');
  restorePage(saved ?? centered);
}

function routeParams(index = routeIndex) {
  return { chassis: data.chassis, vehicle: vehicleIndex, route: index };
}

function positionSlide(offset) {
  $('diagram-viewer').style.setProperty('--slide', offset + 'px');
}

function loadAdjacent(run) {
  for (const [offset, id] of [[-1, 'preview-previous'], [1, 'preview-next']]) {
    const index = series[page + offset];
    if (index === undefined) continue;
    const img = $(id);
    const current = () => run === diagramRun;
    get('/api/diagram', routeParams(index)).then(async diagram => {
      if (!current()) return;
      await loadImage(img, diagram.illustration_id, current);
      if (!current()) return;
      await img.decode();
      if (!current()) return;
      adjacent.set(index, {img, diagram});
      img.hidden = false;
    }).catch(() => {});
  }
}

async function showDiagram(nextPage, position) {
  const index = series[nextPage];
  const cached = adjacent.get(index);
  const src = cached?.img.dataset.url;
  const drawing = $('diagram-viewer').closest('.drawing');
  const height = position && drawing.getBoundingClientRect().height;
  if (src) delete cached.img.dataset.url;
  resetDiagram();
  if (height) {
    drawing.style.minHeight = height + 'px';
    restorePage(position);
  }
  page = nextPage;
  const run = diagramRun;
  const route = routesForVehicle()[index];
  routeIndex = index;
  $('diagram-title').textContent = route.illustration;
  $('diagram-navigation').hidden = series.length < 2;
  $('diagram-count').textContent = `Diagram ${page + 1} of ${series.length}`;
  $('previous-diagram').disabled = page === 0;
  $('next-diagram').disabled = page === series.length - 1;
  $('diagram-status').textContent = 'Loading diagram…';
  try {
    const diagram = cached?.diagram ?? await get('/api/diagram', routeParams(index));
    if (run !== diagramRun) return;
    activeDiagram = diagram;
    $('diagram').width = diagram.width;
    $('diagram').height = diagram.height;
    $('stage').style.setProperty('--fit-width', `calc(68svh * ${diagram.width / diagram.height})`);
    $('diagram').alt = 'Parts diagram ' + route.illustration;
    if (src) {
      $('diagram').dataset.url = src;
      $('diagram').src = src;
    } else {
      await loadImage($('diagram'),diagram.illustration_id,()=>run===diagramRun);
    }
    if(run!==diagramRun)return;
    $('diagram-viewer').hidden = false;
    loadAdjacent(run);
    const markers = diagram.hotspots.map(h => {
      const button = node('button', '');
      button.type = 'button';
      button.title = 'PNC ' + h.pnc;
      button.setAttribute('aria-label', 'Look up PNC ' + h.pnc);
      button.dataset.pnc = h.pnc;
      button.style.left = h.x / diagram.width * 100 + '%';
      button.style.top = h.y / diagram.height * 100 + '%';
      button.style.width = h.width / diagram.width * 100 + '%';
      button.style.height = h.height / diagram.height * 100 + '%';
      button.addEventListener('click', () => showParts(h.pnc));
      return button;
    });
    $('overlays').replaceChildren(...markers);
    const allPncs = [...new Set(diagram.hotspots.map(h => h.pnc))].sort();
    options($('callout'), [['', 'Select a PNC'], ...allPncs.map(pnc => [pnc, pnc])]);
    $('callout').hidden = $('callout-label').hidden = !allPncs.length;
    $('diagram-status').textContent = (diagram.recovered ? 'Recovered illustration preview · ' : '') +
      (markers.length ? 'Select a highlighted callout or choose a PNC below.' : 'No recorded hotspots on this diagram.');
    if (centerOnOpen) {
      centerOnOpen = false;
      requestAnimationFrame(() => {
        if (run !== diagramRun) return;
        const frame = $('diagram-viewer');
        const bounds = frame.getBoundingClientRect();
        const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
        const preferredTop = window.scrollY + bounds.top + (bounds.height - visibleHeight) / 2;
        const maxTop = document.documentElement.scrollHeight - window.innerHeight;
        drawing.style.setProperty('--center-room', Math.max(0, Math.ceil(preferredTop - maxTop)) + 'px');
        restorePage({left:window.scrollX, top:preferredTop});
      });
    }
  } catch (error) {
    if (run === diagramRun) $('diagram-status').textContent = error.message;
  } finally {
    if (run === diagramRun && height) {
      // Keep enough page height during loading to avoid clamping the scroll.
      // If the user moved while the image loaded, keep their newer position.
      const current = pagePosition();
      drawing.style.minHeight = '';
      restorePage(current);
    }
  }
}

function backToSubgroups() {
  const tile = returnTile;
  const position = subgroupPosition;
  centerOnOpen = false;
  resetDiagram();
  const run = diagramRun;
  const drawing = $('workspace').querySelector('.drawing');
  drawing.hidden = true;
  drawing.style.removeProperty('--center-room');
  $('workspace').querySelector('.browse').hidden = false;
  subgroupPosition = undefined;
  if (!position) return;
  const restoreTile = () => {
    if (run !== diagramRun || !tile?.isConnected) return;
    const top = window.scrollY + tile.getBoundingClientRect().top - position.tileTop;
    restorePage({left:position.left, top});
  };
  restoreTile();
  // Safari can finish native gesture scrolling after the view has changed.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (run !== diagramRun || !tile?.isConnected) return;
    tile.focus({preventScroll:true});
    restoreTile();
  }));
}

function finishSlide(offset, action) {
  const viewer = $('diagram-viewer');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) { positionSlide(0); action?.(); return; }
  viewer.classList.add('sliding');
  positionSlide(offset);
  slideTimer = setTimeout(() => {
    slideTimer = undefined;
    viewer.classList.remove('sliding');
    positionSlide(0);
    action?.();
  }, 200);
}

function moveDiagram(step) {
  const next = page + step;
  if (slideTimer || next < 0 || next >= series.length) return;
  if (!$('diagram-viewer').hidden && adjacent.has(series[next])) {
    finishSlide(-step * $('diagram-viewer').clientWidth, () => showDiagram(next, pagePosition()));
  } else {
    showDiagram(next, pagePosition());
  }
}

const viewer = $('diagram-viewer');
const drawingPanel = viewer.closest('.drawing');
drawingPanel.addEventListener('touchstart', event => {
  if (slideTimer) return;
  if (event.touches.length !== 1 || (window.visualViewport?.scale ?? 1) > 1.01) {
    swipe = undefined;
    positionSlide(0);
    return;
  }
  const {clientX:x, clientY:y} = event.touches[0];
  swipe = {x, y, dx:0, horizontal:false, onImage:viewer.contains(event.target)};
}, {passive:true});
drawingPanel.addEventListener('touchmove', event => {
  if (!swipe || event.touches.length !== 1) return;
  const point = event.touches[0];
  const dx = point.clientX - swipe.x;
  const dy = point.clientY - swipe.y;
  if (!swipe.onImage && dx < 0) { swipe = undefined; return; }
  if (!swipe.horizontal) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { swipe = undefined; return; }
    if (Math.abs(dx) <= 10) return;
    swipe.horizontal = true;
  }
  if (event.cancelable) event.preventDefault();
  swipe.dx = dx;
  const width = viewer.clientWidth;
  const next = page + (dx > 0 ? -1 : 1);
  if (swipe.onImage) positionSlide(adjacent.has(series[next]) ? Math.max(-width, Math.min(width, dx)) : dx * 0.22);
}, {passive:false});
drawingPanel.addEventListener('touchend', event => {
  const gesture = swipe;
  swipe = undefined;
  if (!gesture?.horizontal) return;
  if (Math.abs(gesture.dx) < Math.min(64, drawingPanel.clientWidth / 5)) { finishSlide(0); return; }
  if (event.cancelable) event.preventDefault();
  if (gesture.dx > 0 && (page === 0 || !gesture.onImage)) { backToSubgroups(); return; }
  const next = page + (gesture.dx > 0 ? -1 : 1);
  if (next < 0 || next >= series.length) { finishSlide(0); return; }
  moveDiagram(next - page);
}, {passive:false});
drawingPanel.addEventListener('touchcancel', () => {
  swipe = undefined;
  positionSlide(0);
});

function renderParts(result) {
  const section = $('parts');
  const view = result.presentation;
  section.replaceChildren(node('h2', 'PNC ' + result.pnc + ' · Parts candidates'));
  const status = {
    single_candidate: 'One candidate', review_alternatives: 'Review alternatives',
    no_candidate_under_supported_rules: 'No candidate under supported rules',
    unresolved_no_candidate: 'Unresolved lookup',
    vehicle_not_found: 'Vehicle not found', ambiguous_vehicle: 'Ambiguous vehicle',
  };
  section.append(node('p', status[view.status] ?? view.status));
  const blockers = [...new Set([...view.blockers, ...view.baseline_blockers])];
  if (blockers.length) section.append(node('p', 'Open conditions: ' + blockers.join(', ')));
  if (!view.physical_rows.length) return;

  const wrap = node('div', '');
  wrap.className = 'table-wrap';
  const table = node('table', '');
  const header = table.createTHead().insertRow();
  for (const label of ['Part number', 'Qty', 'Supply / details', 'Replacement evidence']) {
    const th = node('th', label);
    th.scope = 'col';
    header.append(th);
  }
  const body = table.createTBody();
  for (const part of view.physical_rows) {
    const row = body.insertRow();
    const evidence = view.relationships[part.relationship_key];
    const details = part.source_row?.pbook?.descriptions;
    const relation = part.immediate_replacement ? 'PBOOK: ' + part.immediate_replacement : '';
    const next = evidence?.records?.[part.relationship_key]?.rep?.physical?.next?.map(item => item.part_number).filter(Boolean).join(", ");
    const values = [
      part.display_part_number ?? '—', part.quantity ?? '—',
      [part.supply_label, details?.part_spec?.text, details?.remarks?.text, details?.color?.text].filter(Boolean).join(' · ') || '—',
      [relation, next && 'REP: ' + next].filter(Boolean).join(' · ') || (evidence ? 'See record details' : '—'),
    ];
    for (const value of values) row.insertCell().textContent = value;
    if (evidence) {
      const more = node('details', '');
      more.append(node('summary', 'Record details'), node('pre', JSON.stringify(evidence, null, 2)));
      row.lastElementChild.append(more);
    }
  }
  wrap.append(table);
  section.append(wrap);
}

async function showParts(pnc) {
  if (!activeDiagram || !pnc) return;
  const run = ++partsRun;
  $('callout').value = pnc;
  for (const marker of $('overlays').children) marker.setAttribute('aria-pressed', String(marker.dataset.pnc === pnc));
  if (!$('parts-dialog').open) {
    partsPosition = { position:pagePosition(), diagramRun };
    $('parts-dialog').showModal();
  }
  $('parts').replaceChildren(node('p', 'Looking up PNC ' + pnc + '…'));
  try {
    const result = await get('/api/parts', { ...routeParams(), pnc });
    if (run === partsRun) renderParts(result);
  } catch (error) {
    if (run === partsRun) $('parts').replaceChildren(node('p', error.message));
  }
}

$('vehicle').addEventListener('change', () => showVehicle());
for (const event of ['pointerdown', 'wheel', 'keydown']) {
  document.addEventListener(event, () => clearTimeout(savedCatalogueScroll), {passive:true});
}
function backToCategories() {
  if (!category) return;
  browsePositions.set(category, pagePosition());
  const position = browsePositions.get(null);
  showCategories();
  const run = diagramRun;
  const tile = [...$('browse-tiles').children].find(button => button.dataset.category === categoryTileName);
  restorePage(position);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (run !== diagramRun || category) return;
    (tile ?? $('browse-title')).focus({preventScroll:true});
    restorePage(position);
  }));
}

const browsePanel = $('browse-tiles').closest('.browse');
let categorySwipe;
browsePanel.addEventListener('touchstart', event => {
  categorySwipe = undefined;
  if (!category || event.touches.length !== 1 || (window.visualViewport?.scale ?? 1) > 1.01) return;
  const {clientX, clientY} = event.touches[0];
  categorySwipe = {x:clientX, y:clientY, horizontal:false};
}, {passive:true});
browsePanel.addEventListener('touchmove', event => {
  if (!categorySwipe || event.touches.length !== 1) return;
  const dx = event.touches[0].clientX - categorySwipe.x;
  const dy = Math.abs(event.touches[0].clientY - categorySwipe.y);
  if (!categorySwipe.horizontal) {
    if (dx < -10 || (dy > 10 && dy >= dx)) { categorySwipe = undefined; return; }
    if (dx <= 10 || dx < dy * 1.35) return;
    categorySwipe.horizontal = true;
  }
  if (event.cancelable) event.preventDefault();
}, {passive:false});
browsePanel.addEventListener('touchend', event => {
  const gesture = categorySwipe;
  categorySwipe = undefined;
  if (!gesture?.horizontal || event.touches.length) return;
  const dx = event.changedTouches[0].clientX - gesture.x;
  const dy = Math.abs(event.changedTouches[0].clientY - gesture.y);
  if (dx < 64 || dx < dy * 1.35) return;
  if (event.cancelable) event.preventDefault();
  backToCategories();
}, {passive:false});
browsePanel.addEventListener('touchcancel', () => { categorySwipe = undefined; });

$('back-to-categories').addEventListener('click', backToCategories);
$('back-to-diagrams').addEventListener('click', backToSubgroups);
$('previous-diagram').addEventListener('click', () => moveDiagram(-1));
$('next-diagram').addEventListener('click', () => moveDiagram(1));
$('parts-dialog').addEventListener('close', () => {
  if ($('parts-dialog').open) return;
  partsRun++;
  $('callout').value = '';
  if (partsPosition?.diagramRun === diagramRun) restorePage(partsPosition.position);
  partsPosition = undefined;
});
$('callout').addEventListener('change', event => showParts(event.target.value));
$('search').addEventListener('submit', event => {
  event.preventDefault();
  findChassis($('chassis').value.trim());
});
$('clear-chassis').addEventListener('click', () => {
  searchRun++;
  $('chassis').value = '';
  $('saved-chassis').value = '';
  closeVehicleEditor();
  resetDiagram();
  clearTiles();
  browsePositions.clear();
  category = undefined;
  categoryTileName = undefined;
  subgroupPosition = undefined;
  series = [];
  page = 0;
  data = undefined;
  $('vehicle').replaceChildren();
  $('vehicle-choice').hidden = true;
  $('vehicle-panel').hidden = true;
  $('workspace').hidden = true;
  $('summary').textContent = '';
  $('status').textContent = '';
  $('saved-status').textContent = '';
});

async function findChassis(chassis, {fromSavedVehicle = false} = {}) {
  const run = ++searchRun;
  if (!fromSavedVehicle) $('saved-chassis').value = '';
  closeVehicleEditor();
  resetDiagram();
  clearTiles();
  $('vehicle-panel').hidden = $('workspace').hidden = true;
  $('status').textContent = 'Searching for chassis…';
  try {
    const result = await get('/api/browse', {chassis});
    if (run !== searchRun) return;
    data = result;
    if (!data.vehicles.length) {
      $('status').textContent = 'Chassis not found.';
      return;
    }
    options($('vehicle'), data.vehicles.map((v, i) => [i, [v.model, v.catalogue, 'Disc ' + v.disc].filter(Boolean).join(' · ')]));
    $('vehicle-panel').hidden = false;
    $('vehicle-choice').hidden = data.vehicles.length < 2;
    updateSaveButton();
    showVehicle({fromSavedVehicle});
  } catch (error) {
    if (run === searchRun) $('status').textContent = error.message;
  }
}

let partSearchRun = 0;
function renderPartSearch(result, run) {
  const section = $('find-part-results');
  section.replaceChildren();
  if (!result.found) {
    $('find-part-status').textContent = 'No exact part-number or PNC records found for ' + result.partNumber + '.';
    return;
  }
  const models = new Set([...result.partApplications, ...result.pncApplications].map(row => row.model_context).filter(Boolean));
  const truncated = result.pncApplicationsTruncated || result.partApplicationsTruncated;
  $('find-part-status').textContent = 'Catalogue evidence found for ' + result.partNumber + (models.size ? ' · ' + models.size + (truncated ? '+' : '') + ' models shown' : '') + '.';
  const sourceRows = result.partApplications.length ? result.partApplications : result.pncApplications;
  const representative = sourceRows[0] ?? {};
  const searchedByPnc = result.partApplications.length === 0 && result.pncApplications.length > 0;
  const partName = representative.pnc_description || result.partDetails?.part_spec?.text || 'Name unavailable';
  const summary = node('article', '');
  summary.className = 'part-summary';
  const thumbnail = node('img', '');
  thumbnail.className = 'part-summary-thumbnail';
  thumbnail.alt = representative.main_group && representative.sub_group
    ? 'Subgroup ' + representative.main_group + '-' + representative.sub_group + ' illustration'
    : 'Subgroup illustration unavailable';
  const preview = node('div', '');
  preview.className = 'part-summary-preview';
  preview.append(thumbnail);
  const identity = node('div', '');
  identity.className = 'part-summary-identity';
  identity.append(node('p', 'Part number: ' + (searchedByPnc ? representative.part_number ?? '—' : result.partNumber)));
  identity.append(node('p', 'PNC: ' + (representative.pnc ?? (searchedByPnc ? result.partNumber : '—'))));
  identity.append(node('p', 'Part name: ' + partName));
  summary.append(preview, identity);
  section.append(summary);
  const applicable = node('details', '');
  applicable.className = 'part-applicable-details';
  const applicableLabel = node('summary', 'Applicable Models');
  if (models.size) applicableLabel.append(node('span', models.size + (truncated ? '+' : '') + ' models'));
  applicable.append(applicableLabel);
  const detailSection = node('div', '');
  detailSection.className = 'part-detail-content';
  applicable.append(detailSection);
  section.append(applicable);
  const descriptions = result.partDetails ?? {};
  for (const [key, label] of [['part_spec', 'Part specification'], ['remarks', 'Remarks'], ['color', 'Colour']]) {
    const value = descriptions[key]?.text;
    if (!value) continue;
    detailSection.append(node('p', label + ': ' + value));
  }
  if (result.replacement) detailSection.append(node('p', 'Stored replacement reference: ' + result.replacement));
  if (result.replacementTrace?.path?.length > 1) {
    detailSection.append(node('p', 'Recorded replacement path: ' + result.replacementTrace.path.join(' → ') + ' (' + result.replacementTrace.status.replaceAll('_', ' ') + ')'));
  }
  if (result.relatedParts.length) {
    detailSection.append(node('h2', 'Related part records'));
    const list = document.createElement('ul');
    for (const item of result.relatedParts) list.append(node('li', (item.part_number ?? 'Unknown number') + ' · ' + item.relation));
    detailSection.append(list);
  }
  const addApplications = (heading, rows, wasTruncated, includePart) => {
    if (!rows.length) return;
    detailSection.append(node('h2', heading));
    const wrap = node('div', '');
    wrap.className = 'table-wrap';
    const table = document.createElement('table');
    const labels = includePart
      ? ['Part number', 'Model', 'PNC', 'Group', 'Subgroup', 'Start · end', 'Qty', 'Option']
      : ['Model', 'PNC', 'Group', 'Subgroup', 'Start · end', 'Qty', 'Option'];
    const header = table.createTHead().insertRow();
    for (const label of labels) header.append(node('th', label));
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      const values = [
        ...(includePart ? [row.part_number ?? '—'] : []),
        row.model_context ?? '—',
        [row.pnc ?? '—', row.pnc_description].filter(Boolean).join(' · '),
        row.main_group ?? '—', row.sub_group ?? '—',
        [row.start_date ?? '—', row.end_date ?? '—'].join(' · '),
        row.quantity ?? '—', row.opc ?? '—',
      ];
      for (const value of values) tr.insertCell().textContent = String(value);
    }
    wrap.append(table);
    detailSection.append(wrap);
    if (wasTruncated) detailSection.append(node('p', 'Showing the first 500 catalogue entries. Narrow the search to see fewer results.'));
  };
  addApplications('Catalogue entries using part number ' + result.partNumber, result.partApplications, result.partApplicationsTruncated, false);
  addApplications('Catalogue entries for PNC ' + result.partNumber, result.pncApplications, result.pncApplicationsTruncated, true);
  detailSection.append(node('p', 'These are catalogue records from the chassis data pack. They are not chassis-specific fitment confirmation; stored replacement references do not prove interchangeability.'));
  if (representative.main_group && representative.sub_group) {
    get('/api/subgroup-thumbnail', {group:representative.main_group, subgroup:representative.sub_group})
      .then(id => { if (id && run === partSearchRun && thumbnail.isConnected) return loadImage(thumbnail, id, () => run === partSearchRun && thumbnail.isConnected); })
      .catch(() => {});
  }
}

$('find-part-form').addEventListener('submit', async event => {
  event.preventDefault();
  const run = ++partSearchRun;
  const partNumber = $('find-part-number').value.trim();
  $('find-part-status').textContent = 'Searching the imported chassis catalogue by part number and PNC…';
  $('find-part-results').replaceChildren();
  try {
    const result = await get('/api/find-part', {partNumber});
    if (run === partSearchRun) renderPartSearch(result, run);
  } catch (error) {
    if (run === partSearchRun) $('find-part-status').textContent = error.message;
  }
});
let partSearchRun = 0;
function renderPartSearch(result, run) {
  const section = $('find-part-results');
  section.replaceChildren();
  if (!result.found) {
    $('find-part-status').textContent = 'No exact part-number or PNC records found for ' + result.partNumber + '.';
    return;
  }
  const models = new Set([...result.partApplications, ...result.pncApplications].map(row => row.model_context).filter(Boolean));
  const truncated = result.pncApplicationsTruncated || result.partApplicationsTruncated;
  $('find-part-status').textContent = 'Catalogue evidence found for ' + result.partNumber + (models.size ? ' · ' + models.size + (truncated ? '+' : '') + ' models shown' : '') + '.';
  const sourceRows = result.partApplications.length ? result.partApplications : result.pncApplications;
  const representative = sourceRows[0] ?? {};
  const searchedByPnc = result.partApplications.length === 0 && result.pncApplications.length > 0;
  const partName = representative.pnc_description || result.partDetails?.part_spec?.text || 'Name unavailable';
  const summary = node('article', '');
  summary.className = 'part-summary';
  const thumbnail = node('img', '');
  thumbnail.className = 'part-summary-thumbnail';
  thumbnail.alt = representative.main_group && representative.sub_group
    ? 'Subgroup ' + representative.main_group + '-' + representative.sub_group + ' illustration'
    : 'Subgroup illustration unavailable';
  const preview = node('div', '');
  preview.className = 'part-summary-preview';
  preview.append(thumbnail);
  const identity = node('div', '');
  identity.className = 'part-summary-identity';
  identity.append(node('p', 'Part number: ' + (searchedByPnc ? representative.part_number ?? '—' : result.partNumber)));
  identity.append(node('p', 'PNC: ' + (representative.pnc ?? (searchedByPnc ? result.partNumber : '—'))));
  identity.append(node('p', 'Part name: ' + partName));
  summary.append(preview, identity);
  section.append(summary);
  const applicable = node('details', '');
  applicable.className = 'part-applicable-details';
  const applicableLabel = node('summary', 'Applicable Models');
  if (models.size) applicableLabel.append(node('span', models.size + (truncated ? '+' : '') + ' models'));
  applicable.append(applicableLabel);
  const detailSection = node('div', '');
  detailSection.className = 'part-detail-content';
  applicable.append(detailSection);
  section.append(applicable);
  const descriptions = result.partDetails ?? {};
  for (const [key, label] of [['part_spec', 'Part specification'], ['remarks', 'Remarks'], ['color', 'Colour']]) {
    const value = descriptions[key]?.text;
    if (!value) continue;
    detailSection.append(node('p', label + ': ' + value));
  }
  if (result.replacement) detailSection.append(node('p', 'Stored replacement reference: ' + result.replacement));
  if (result.replacementTrace?.path?.length > 1) {
    detailSection.append(node('p', 'Recorded replacement path: ' + result.replacementTrace.path.join(' → ') + ' (' + result.replacementTrace.status.replaceAll('_', ' ') + ')'));
  }
  if (result.relatedParts.length) {
    detailSection.append(node('h2', 'Related part records'));
    const list = document.createElement('ul');
    for (const item of result.relatedParts) list.append(node('li', (item.part_number ?? 'Unknown number') + ' · ' + item.relation));
    detailSection.append(list);
  }
  const addApplications = (heading, rows, wasTruncated, includePart) => {
    if (!rows.length) return;
    detailSection.append(node('h2', heading));
    const wrap = node('div', '');
    wrap.className = 'table-wrap';
    const table = document.createElement('table');
    const labels = includePart
      ? ['Part number', 'Model', 'PNC', 'Group', 'Subgroup', 'Start · end', 'Qty', 'Option']
      : ['Model', 'PNC', 'Group', 'Subgroup', 'Start · end', 'Qty', 'Option'];
    const header = table.createTHead().insertRow();
    for (const label of labels) header.append(node('th', label));
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      const values = [
        ...(includePart ? [row.part_number ?? '—'] : []),
        row.model_context ?? '—',
        [row.pnc ?? '—', row.pnc_description].filter(Boolean).join(' · '),
        row.main_group ?? '—', row.sub_group ?? '—',
        [row.start_date ?? '—', row.end_date ?? '—'].join(' · '),
        row.quantity ?? '—', row.opc ?? '—',
      ];
      for (const value of values) tr.insertCell().textContent = String(value);
    }
    wrap.append(table);
    detailSection.append(wrap);
    if (wasTruncated) detailSection.append(node('p', 'Showing the first 500 catalogue entries. Narrow the search to see fewer results.'));
  };
  addApplications('Catalogue entries using part number ' + result.partNumber, result.partApplications, result.partApplicationsTruncated, false);
  addApplications('Catalogue entries for PNC ' + result.partNumber, result.pncApplications, result.pncApplicationsTruncated, true);
  detailSection.append(node('p', 'These are catalogue records from the chassis data pack. They are not chassis-specific fitment confirmation; stored replacement references do not prove interchangeability.'));
  if (representative.main_group && representative.sub_group) {
    get('/api/subgroup-thumbnail', {group:representative.main_group, subgroup:representative.sub_group})
      .then(id => { if (id && run === partSearchRun && thumbnail.isConnected) return loadImage(thumbnail, id, () => run === partSearchRun && thumbnail.isConnected); })
      .catch(() => {});
  }
}

$('find-part-form').addEventListener('submit', async event => {
  event.preventDefault();
  const run = ++partSearchRun;
  const partNumber = $('find-part-number').value.trim();
  $('find-part-status').textContent = 'Searching the imported chassis catalogue by part number and PNC…';
  $('find-part-results').replaceChildren();
  try {
    const result = await get('/api/find-part', {partNumber});
    if (run === partSearchRun) renderPartSearch(result, run);
  } catch (error) {
    if (run === partSearchRun) $('find-part-status').textContent = error.message;
  }
});

import {get,loadImage,releaseImage} from './browser.js';
import {availableYears, matchingVehicleEntries, vehicleEntries} from './vehicle-name-filters.mjs';
import {setAppearance} from '../appearance.js';
import {initDataPackSettings} from './settings-data-packs.js';
import {initPartsList} from './parts-list.js';
const $ = id => document.getElementById(id);
const node = (tag, label) => Object.assign(document.createElement(tag), { textContent: label });
const addPartButton = initPartsList();

for (const dialog of document.querySelectorAll('dialog')) {
  if (!dialog.hasAttribute('closedby')) dialog.setAttribute('closedby', 'any');
  if (dialog.getAttribute('closedby') !== 'any') continue;
  // Older browsers retarget backdrop clicks to the dialog without dismissing it.
  if ('closedBy' in dialog) continue;
  let startedOutside = false;
  const isBackdrop = event => {
    if (event.target !== dialog) return false;
    const {left, right, top, bottom} = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
  };
  dialog.addEventListener('pointerdown', event => {
    startedOutside = event.isPrimary && event.button === 0 && isBackdrop(event);
  });
  dialog.addEventListener('pointercancel', () => { startedOutside = false; });
  dialog.addEventListener('close', () => { startedOutside = false; });
  dialog.addEventListener('click', event => {
    if (startedOutside && dialog.open && isBackdrop(event)) dialog.close();
    startedOutside = false;
  });
}

let data, vehicleIndex = 0, routeIndex, activeDiagram;
let searchRun = 0, diagramRun = 0, partsRun = 0;
let savedCatalogueScroll;
let series = [], page = 0, returnTile, swipe, slideTimer;
const referenceHistory = [];
const adjacent = new Map();
const browsePositions = new Map();
let category, categoryTileName, subgroupPosition, partsPosition, centerOnOpen = false;
let browseOwner = 'vehicles', genericResult, genericScope, genericRun = 0, genericModels;
let genericSearchStarted = false;
let genericClassificationModels = new Map();

function currentBrowseVehicle() {
  return browseOwner === 'generic' ? genericResult : data?.vehicles[vehicleIndex];
}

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
  return currentBrowseVehicle().routes;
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
const vehicleNoteLimit = $('vehicle-note').maxLength;
const savedChassisPattern = /^[A-Z0-9]{1,10}-[A-Z0-9]{1,7}$/;
const vehicleBackupFormat = 'asa-saved-vehicles';

function options(select, entries) {
  select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
}

const searchTabs = [...document.querySelectorAll('[data-search-tab]')];
function selectSearchTab(name, {focus = false} = {}) {
  const selected = searchTabs.find(tab => tab.dataset.searchTab === name);
  if (!selected) return;
  const changesCatalogue = name !== 'find-part' && name !== browseOwner;
  if (changesCatalogue) resetCatalogueView();
  for (const tab of searchTabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !active;
  }
  if (changesCatalogue) {
    browseOwner = name;
    $(selected.getAttribute('aria-controls')).append($('workspace'));
    const vehicle = currentBrowseVehicle();
    $('workspace').hidden = !vehicle?.routes.length;
    if (vehicle?.routes.length) showCategories({position:false});
  }
  if (name === 'generic') loadGenericModels();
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
          typeof entry?.chassis === 'string' && savedChassisPattern.test(entry.chassis) &&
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
  button.hidden = !savedVehiclesReady || !data?.vehicles.length;
  const entry = data?.vehicles.length ? savedVehicles.find(vehicle => vehicle.chassis === data.chassis) : undefined;
  if (entry) $('saved-chassis').value = entry.chassis;
  button.textContent = entry ? 'Edit Saved Vehicle' : 'Save Vehicle';
  $('vehicle-notes').hidden = !entry;
  if (!entry) closeNotesEditor();
  const note = typeof entry?.note === 'string' ? entry.note : '';
  $('vehicle-notes-text').textContent = note || 'No notes yet.';
  $('edit-vehicle-notes').textContent = note ? 'Edit Notes' : 'Add Notes';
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
  $('settings-saved-count').textContent = `${sorted.length} of ${savedVehicleLimit} saved vehicles · Stored on this device`;
  $('export-vehicles').disabled = !sorted.length;
  $('restore-vehicles').disabled = false;
  updateSaveButton();
}

const settingsTabs = [...$('settings-page').querySelectorAll('[role="tab"]')];
let settingsReturnPosition;
let needsDataPacks = false;
const refreshPackStatus = initDataPackSettings({
  onChange(action) {
    if (action === 'clear') {
      genericModels = undefined;
      $('generic-vehicle').disabled = true;
      $('generic-form').reset();
      $('clear-chassis').click();
      $('find-part-form').reset();
    }
    if (action === 'import' && !$('panel-generic').hidden) loadGenericModels();
  },
  onStatus(packs) {
    needsDataPacks = packs.length === 2 && packs.every(pack => pack.installed === false);
    renderHome();
  },
});
refreshPackStatus();

function renderHome() {
  const showingSettings = !$('settings-page').hidden;
  $('search-page').hidden = showingSettings || needsDataPacks;
  $('welcome-page').hidden = showingSettings || !needsDataPacks;
}

function selectSettingsTab(tab) {
  for (const choice of settingsTabs) {
    const active = choice === tab;
    choice.setAttribute('aria-selected', String(active));
    choice.tabIndex = active ? 0 : -1;
    $(choice.getAttribute('aria-controls')).hidden = !active;
  }
  if (tab.id === 'settings-data-tab') refreshPackStatus();
}

function showSettings(open, tab) {
  if (open) settingsReturnPosition = pagePosition();
  $('settings-page').hidden = !open;
  renderHome();
  $('open-settings').setAttribute('aria-expanded', String(open));
  if (open) {
    selectSettingsTab(tab ?? settingsTabs.find(choice => choice.getAttribute('aria-selected') === 'true'));
    window.scrollTo({top:0, behavior:'instant'});
    $('settings-title').focus({preventScroll:true});
  } else {
    $('open-settings').focus({preventScroll:true});
    restorePage(settingsReturnPosition);
  }
}

$('open-settings').addEventListener('click', () => showSettings($('settings-page').hidden));
$('close-settings').addEventListener('click', () => showSettings(false));
$('welcome-data-pack').addEventListener('click', () => showSettings(true, $('settings-data-tab')));
for (const [index, tab] of settingsTabs.entries()) {
  tab.addEventListener('click', () => selectSettingsTab(tab));
  tab.addEventListener('keydown', event => {
    const target = event.key === 'Home' ? settingsTabs[0] : event.key === 'End' ? settingsTabs.at(-1)
      : ['ArrowLeft','ArrowRight'].includes(event.key) ? settingsTabs[1-index] : null;
    if (!target) return;
    event.preventDefault();
    selectSettingsTab(target);
    target.focus();
  });
}

const appearanceButtons = [...$('settings-appearance').querySelectorAll('[data-appearance-mode]')];
for (const button of appearanceButtons) {
  button.setAttribute('aria-pressed', String(button.dataset.appearanceMode === document.documentElement.dataset.appearance));
  button.addEventListener('click', () => {
    setAppearance(button.dataset.appearanceMode);
    for (const choice of appearanceButtons) choice.setAttribute('aria-pressed', String(choice === button));
  });
}

$('export-vehicles').addEventListener('click', async () => {
  const status = $('vehicle-backup-status');
  try {
    const vehicles = await accessSavedVehicles();
    if (!vehicles.length) {
      status.textContent = 'There are no saved vehicles to export.';
      return;
    }
    const backup = {format:vehicleBackupFormat, schema:1, vehicles};
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)], {type:'application/json'}));
    const link = Object.assign(document.createElement('a'), {href:url, download:'asa-pocket-saved-vehicles.json'});
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = 'Backup exported.';
  } catch {
    status.textContent = 'Could not export saved vehicles.';
  }
});

$('restore-vehicles').addEventListener('click', () => $('vehicle-backup-file').click());
$('vehicle-backup-file').addEventListener('change', async event => {
  const file = event.currentTarget.files[0];
  event.currentTarget.value = '';
  if (!file) return;
  const status = $('vehicle-backup-status');
  const restore = $('restore-vehicles');
  restore.disabled = true;
  status.textContent = 'Checking saved vehicle backup…';
  try {
    if (file.size > 65536) throw Error('The backup file is larger than expected.');
    const backup = JSON.parse(await file.text());
    if (backup?.format !== vehicleBackupFormat || backup.schema !== 1 ||
        !Array.isArray(backup.vehicles) || backup.vehicles.length > savedVehicleLimit) {
      throw Error('This is not a supported saved vehicle backup.');
    }
    const incoming = new Map();
    for (const entry of backup.vehicles) {
      const chassis = typeof entry?.chassis === 'string' ? entry.chassis.trim().toUpperCase() : '';
      if (!savedChassisPattern.test(chassis) || typeof entry.nickname !== 'string' ||
          entry.nickname.length > 80 || incoming.has(chassis) ||
          (entry.note !== undefined && (typeof entry.note !== 'string' || entry.note.length > vehicleNoteLimit))) {
        throw Error('The backup contains an invalid or duplicate vehicle.');
      }
      const note = entry.note?.trim();
      incoming.set(chassis, {chassis, nickname:entry.nickname.trim() || chassis, ...(note ? {note} : {})});
    }
    let added = 0;
    savedVehicles = await accessSavedVehicles(entries => {
      for (const entry of entries) incoming.delete(entry.chassis);
      added = incoming.size;
      if (entries.length + added > savedVehicleLimit) {
        throw Error('There is not room for all vehicles in this backup.');
      }
      return [...entries, ...incoming.values()];
    });
    renderSavedVehicles();
    status.textContent = added ? `Restored ${added} saved vehicle${added === 1 ? '' : 's'}.`
      : 'All vehicles from this backup are already saved.';
  } catch (error) {
    status.textContent = `Restore failed. ${error.message}`;
  } finally {
    restore.disabled = false;
  }
});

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
      const previous = entries.find(entry => entry.chassis === chassis);
      return [...remaining, { ...previous, chassis, nickname }];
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

const notesForm = $('vehicle-notes-form');
const notesButton = $('edit-vehicle-notes');
const noteField = $('vehicle-note');
const notesStatus = $('vehicle-notes-status');

function closeNotesEditor() {
  notesForm.hidden = true;
  notesButton.hidden = false;
  notesButton.setAttribute('aria-expanded', 'false');
  notesStatus.textContent = '';
}

notesButton.addEventListener('click', () => {
  if (noteField.disabled) return;
  const entry = savedVehicles.find(vehicle => vehicle.chassis === data?.chassis);
  if (!entry) return;
  noteField.value = typeof entry.note === 'string' ? entry.note : '';
  notesButton.hidden = true;
  notesButton.setAttribute('aria-expanded', 'true');
  notesForm.hidden = false;
  noteField.focus();
});
$('cancel-vehicle-notes').addEventListener('click', () => {
  closeNotesEditor();
  notesButton.focus();
});
notesForm.addEventListener('submit', async event => {
  event.preventDefault();
  const chassis = data?.chassis;
  if (!chassis || notesForm.hidden || noteField.disabled) return;
  const note = noteField.value.trim();
  const controls = [...notesForm.elements];
  controls.forEach(control => { control.disabled = true; });
  try {
    savedVehicles = await accessSavedVehicles(entries => {
      if (!entries.some(entry => entry.chassis === chassis)) throw Error('This vehicle is no longer saved.');
      return entries.map(entry => {
        if (entry.chassis !== chassis) return entry;
        const updated = {...entry};
        if (note) updated.note = note;
        else delete updated.note;
        return updated;
      });
    });
    renderSavedVehicles();
    if (data?.chassis === chassis && !notesForm.hidden) {
      closeNotesEditor();
      notesButton.focus();
    }
  } catch (error) {
    if (data?.chassis === chassis && !notesForm.hidden) {
      notesStatus.textContent = error.message || 'Could not save notes.';
    }
  } finally {
    controls.forEach(control => { control.disabled = false; });
  }
});

accessSavedVehicles().then(entries => {
  savedVehicles = entries;
  savedVehiclesReady = true;
  renderSavedVehicles();
}).catch(() => {
  options($('saved-chassis'), [['', 'Saved vehicles unavailable']]);
  $('saved-status').textContent = 'Could not open saved vehicle storage on this device.';
  $('settings-saved-count').textContent = $('saved-status').textContent;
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
  vehicleIndex = Number($('vehicle').value);
  const v = data.vehicles[vehicleIndex];
  const {classification, opc: optionGroup, exterior, interior, production_code: productionCode} = v.specification;
  const identity = [v.model, classification].filter(Boolean).join(' · ');
  const lines = [
    identity && node('p', identity),
    v.classificationDescription && node('p', v.classificationDescription),
    node('p', 'Option · ' + (optionGroup || '—')),
    node('p', 'EXT/INT · ' + (exterior || '—') + ' · ' + (interior || '—')),
    node('p', 'Production date · ' + (productionCode ?? '—')),
  ];
  $('summary').replaceChildren(...lines.filter(Boolean));
  $('status').textContent = v.routes.length ? ''
    : v.catalogue ? 'No diagram routes matched the experimental browse rules.' : 'A unique catalogue could not be selected for this vehicle.';
  if (browseOwner === 'vehicles') {
    browsePositions.clear();
    categoryTileName = undefined;
    subgroupPosition = undefined;
    $('workspace').hidden = !v.routes.length;
    showCategories({fromSavedVehicle});
  }
}

const thumbnailObserver = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue;
    thumbnailObserver.unobserve(target);
    if (!target.isConnected) continue;
    const img = target.querySelector('img');
    loadImage(img, img.dataset.illustration, () => img.isConnected)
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

function addTile(label, detail, indices, open, subgroup) {
  const button = node('button', '');
  button.type = 'button';
  const title = node('strong', label);
  const thumbnail = indices.map(index => routesForVehicle()[index].thumbnail).find(Boolean);
  const preview = node('span', '');
  preview.className = 'tile-preview';
  if (thumbnail) {
    const img = node('img', '');
    img.alt = '';
    img.hidden = true;
    img.dataset.illustration = thumbnail;
    // Compact subgroup artwork encodes the printed group and subgroup in its ID.
    const compact = thumbnail.match(/^1(\d{2})_(\d{3})[A-Z0-9]*K$/);
    const matches = subgroup?.name && compact && subgroup.code === compact[1] + '-' + compact[2];
    img.addEventListener('load', () => {
      if (!img.isConnected) return;
      img.hidden = false;
      if (matches) {
        title.textContent = subgroup.name;
        img.alt = subgroup.code;
      }
    });
    img.addEventListener('error', () => {
      img.hidden = true;
      title.textContent = label;
    });
    preview.append(img);
    thumbnailObserver.observe(preview);
  }
  button.append(preview, title, node('small', detail));
  button.addEventListener('click', () => open(button));
  $('browse-tiles').append(button);
  return button;
}

const subgroupKey = route => route.group + '-' + route.subgroup;

function resetCatalogueView() {
  referenceHistory.length = 0;
  resetDiagram();
  clearTiles();
  browsePositions.clear();
  category = undefined;
  categoryTileName = undefined;
  subgroupPosition = undefined;
  centerOnOpen = false;
  series = [];
  page = 0;
  $('workspace').hidden = true;
}

function showCategories({fromSavedVehicle = false, position = true} = {}) {
  referenceHistory.length = 0;
  resetDiagram();
  centerOnOpen = false;
  $('diagram-viewer').closest('.drawing').style.removeProperty('--center-room');
  clearTiles();
  category = undefined;
  $('workspace').querySelector('.browse').hidden = false;
  $('workspace').querySelector('.drawing').hidden = true;
  $('back-to-categories').hidden = true;
  $('browse-title').textContent = 'Browse Catalogue';
  $('browse-model').textContent = currentBrowseVehicle().model;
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
  if (!position) return;
  if (!fromSavedVehicle) {
    positionBrowse(browsePositions.get(null));
  } else if (indices.length) {
    const run = diagramRun;
    // The iPhone picker may restore the field's scroll as it dismisses.
    savedCatalogueScroll = setTimeout(() => {
      if (run === diagramRun && !category) positionBrowse(null, {focus:false});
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
        referenceHistory.length = 0;
        series = available;
        centerOnOpen = true;
        $('workspace').querySelector('.browse').hidden = true;
        $('workspace').querySelector('.drawing').hidden = false;
        showDiagram(0);
        focusHeading('diagram-title');
      }, {code,name:route.subgroupName});
    $('browse-tiles').lastElementChild.disabled = !count;
  }
  positionBrowse(browsePositions.get(name));
}

function positionBrowse(saved, {focus = !saved} = {}) {
  const grid = $('browse-tiles');
  const tiles = grid.children;
  const model = category ? null : $('browse-model');
  const start = (model ?? tiles[1] ?? tiles[0])?.getBoundingClientRect();
  const end = model ? start : (tiles[2] ?? tiles[1] ?? tiles[0])?.getBoundingClientRect();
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
  if (browseOwner === 'generic') {
    return {...genericScope, model:genericResult.model, classification:genericResult.classification, route:index};
  }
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
  $('diagram-title').textContent = route.subgroupName?.trim() || subgroupKey(route);
  $('back-to-diagrams').textContent = referenceHistory.length ? '‹ Back to previous diagram' : '‹ Back to subgroups';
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
    $('stage').style.setProperty('--fit-width', `calc(76svh * ${diagram.width / diagram.height})`);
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
    const markers = [...(diagram.references ?? []), ...diagram.hotspots].map(h => {
      const button = node('button', '');
      button.type = 'button';
      if (h.targets) {
        const code = h.group + '-' + h.subgroup;
        const label = h.targets.length ? 'Open REF ' + code : 'REF ' + code + ' unavailable';
        button.className = 'diagram-reference';
        button.title = label;
        button.setAttribute('aria-label', label);
        button.addEventListener('click', () => followReference(h));
      } else {
        button.title = 'PNC ' + h.pnc;
        button.setAttribute('aria-label', 'Look up PNC ' + h.pnc);
        button.dataset.pnc = h.pnc;
        button.addEventListener('click', () => showParts(h.pnc));
      }
      button.style.left = h.x / diagram.width * 100 + '%';
      button.style.top = h.y / diagram.height * 100 + '%';
      button.style.width = h.width / diagram.width * 100 + '%';
      button.style.height = h.height / diagram.height * 100 + '%';
      return button;
    });
    $('overlays').replaceChildren(...markers);
    const allPncs = [...new Set(diagram.hotspots.map(h => h.pnc))].sort();
    options($('callout'), [['', 'Select a PNC'], ...allPncs.map(pnc => [pnc, pnc])]);
    $('callout').hidden = $('callout-label').hidden = !allPncs.length;
    $('diagram-status').textContent = (diagram.recovered ? 'Recovered illustration preview · ' : '') +
      (allPncs.length ? 'Select a highlighted callout or choose a PNC below.'
        : markers.length ? 'Select a highlighted reference to open its diagram.' : 'No recorded hotspots on this diagram.');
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

function followReference({group, subgroup, targets}) {
  if (!targets.length) {
    $('diagram-status').textContent = 'REF ' + group + '-' + subgroup + ' is unavailable in this catalogue selection.';
    return;
  }
  referenceHistory.push({series,page,position:pagePosition()});
  adjacent.clear();
  drawingPanel.style.removeProperty('--center-room');
  series = [...targets].sort((a, b) => routesForVehicle()[a].illustration.localeCompare(routesForVehicle()[b].illustration));
  centerOnOpen = true;
  showDiagram(0);
}

function backFromDiagram() {
  const reference = referenceHistory.pop();
  if (reference) {
    adjacent.clear();
    series = reference.series;
    centerOnOpen = false;
    showDiagram(reference.page, reference.position);
    return;
  }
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
  if (gesture.dx > 0 && (page === 0 || !gesture.onImage)) { backFromDiagram(); return; }
  const next = page + (gesture.dx > 0 ? -1 : 1);
  if (next < 0 || next >= series.length) { finishSlide(0); return; }
  moveDiagram(next - page);
}, {passive:false});
drawingPanel.addEventListener('touchcancel', () => {
  swipe = undefined;
  positionSlide(0);
});

function renderPartHeading(section, {model, pnc, partName}) {
  section.replaceChildren(node('h2', [model, 'PNC ' + pnc].filter(Boolean).join(' · ')));
  if (partName) {
    const name = node('p', partName);
    name.className = 'pnc-part-name';
    section.append(name);
  }
}

function renderParts(result) {
  const section = $('parts');
  const view = result.presentation;
  renderPartHeading(section, result);
  const status = {
    review_alternatives: 'Review alternatives',
    no_candidate_under_supported_rules: 'No candidate under supported rules',
    unresolved_no_candidate: 'Unresolved lookup',
    vehicle_not_found: 'Vehicle not found', ambiguous_vehicle: 'Ambiguous vehicle',
  };
  if (view.status !== 'single_candidate') section.append(node('p', status[view.status] ?? view.status));
  const blockers = [...new Set([...view.blockers, ...view.baseline_blockers])];
  if (blockers.length) section.append(node('p', 'Open conditions: ' + blockers.join(', ')));
  if (!view.physical_rows.length) return;
  const parts = view.physical_rows.map(part => ({
    ...part,
    applications: [{
      classifications: part.source_row?.physical?.classifications,
      opc: part.opc,
      start_date: part.start_date,
      end_date: part.end_date,
    }],
  }));
  appendPartTable(section, parts, {
    name:result.partName, pnc:result.pnc, context:[result.model,data?.chassis].filter(Boolean).join(' · '),
  });
}

function appendPartTable(section, parts, identity) {
  const wrap = node('div', '');
  wrap.className = 'table-wrap';
  const table = node('table', '');
  table.className = 'pnc-compact';
  const header = table.createTHead().insertRow();
  for (const label of ['Part Number', 'Qty', 'Part Spec']) {
    const th = node('th', label);
    th.scope = 'col';
    header.append(th);
  }
  const actions = node('th', '');
  actions.scope = 'col';
  actions.setAttribute('aria-label', 'Parts List actions');
  header.append(actions);
  const body = table.createTBody();
  for (const part of parts) {
    const row = body.insertRow();
    const details = part.source_row?.pbook?.descriptions;
    const numberCell = row.insertCell();
    const number = node('span', part.display_part_number ?? '—');
    number.className = 'pnc-part-number';
    numberCell.append(number);
    if (part.immediate_replacement) {
      number.classList.add('pnc-part-number-superseded');
      const replacement = node('div', '');
      replacement.className = 'pnc-new-part';
      replacement.append(node('span', 'New P/N'), node('span', part.immediate_replacement));
      numberCell.append(replacement);
    }
    row.insertCell().textContent = part.quantity ?? '—';
    const specCell = row.insertCell();
    const spec = [details?.part_spec?.text, part.supply_label, details?.remarks?.text, details?.color?.text]
      .filter(Boolean).join(' · ');
    specCell.textContent = spec || '—';
    const item = {...identity, number:part.display_part_number, spec, catalogueQty:part.quantity};
    const varies = part.quantity === 'Varies';
    const actionCell = row.insertCell();
    const add = varies ? null : addPartButton(item, 'Add');
    if (add) actionCell.append(add);
    if (part.applications?.length) {
      const entries = node('ul', '');
      entries.className = 'pnc-applications';
      for (const application of part.applications) {
        const entry = node('li', '');
        const classifications = application.classifications?.length ? application.classifications : ['Classification: —'];
        for (const label of classifications) entry.append(node('div', label));
        entry.append(node('div', 'Option: ' + (application.opc || '—')),
          node('div', [application.start_date ?? '—', application.end_date ?? '—'].join(' - ')));
        if (varies) {
          entry.append(node('div', 'Catalogue qty: ' + (application.quantity ?? '—')));
          const add = addPartButton({...item, number:application.display_part_number,
            catalogueQty:application.quantity,
            context:[identity.context, ...classifications, application.opc && 'Option ' + application.opc,
              [application.start_date,application.end_date].filter(Boolean).join(' – ')].filter(Boolean).join(' · '),
          }, 'Add');
          if (add) entry.append(add);
        }
        entries.append(entry);
      }
      const detailRow = body.insertRow();
      detailRow.className = 'pnc-compact-details';
      detailRow.id = 'pnc-details-' + row.rowIndex;
      detailRow.hidden = true;
      const detailCell = detailRow.insertCell();
      detailCell.colSpan = 4;
      const label = varies ? 'Choose catalogue row' : 'Catalogue details';
      detailCell.append(node('strong', label), entries);
      const toggle = node('button', '');
      toggle.type = 'button';
      toggle.className = 'pnc-detail-toggle';
      toggle.setAttribute('aria-label', label + ' for ' + number.textContent);
      const arrow = node('span', '▸');
      arrow.setAttribute('aria-hidden', 'true');
      number.replaceWith(toggle);
      toggle.append(arrow, number);
      const triggers = [toggle];
      if (varies && entries.querySelector('.add-to-parts-list')) {
        const choose = node('button', 'Choose');
        choose.type = 'button';
        actionCell.append(choose);
        triggers.push(choose);
      }
      for (const trigger of triggers) {
        trigger.setAttribute('aria-controls', detailRow.id);
        trigger.setAttribute('aria-expanded', 'false');
        trigger.addEventListener('click', () => {
          detailRow.hidden = !detailRow.hidden;
          arrow.textContent = detailRow.hidden ? '▸' : '▾';
          for (const control of triggers) control.setAttribute('aria-expanded', String(!detailRow.hidden));
        });
      }
    }
  }
  wrap.append(table);
  section.append(wrap);
}

function renderGenericParts({model, classification, year, pnc, partName, rows}) {
  const section = $('parts');
  renderPartHeading(section, {model, pnc, partName});
  if (!rows.length) {
    section.append(node('p', classification || year ? 'No catalogue part records match the selected filters.' :
      'No catalogue part records for this model and subgroup.'));
    return;
  }
  const byPartNumber = new Map();
  for (const row of rows) {
    if (!byPartNumber.has(row.part_number)) byPartNumber.set(row.part_number, []);
    byPartNumber.get(row.part_number).push(row);
  }
  const parts = [];
  for (const applications of byPartNumber.values()) {
    const representative = applications.find(row => row.display_part_number !== '*') ?? applications[0];
    const quantities = new Set(applications.map(row => row.quantity));
    const supplyLabels = new Set(applications.map(row => row.supply_label));
    parts.push({
      ...representative,
      quantity:quantities.size === 1 ? representative.quantity : 'Varies',
      supply_label:supplyLabels.size === 1 ? representative.supply_label : 'Supply varies',
      applications,
    });
  }
  appendPartTable(section, parts, {name:partName, pnc, context:[model,classification,year].filter(Boolean).join(' · ')});
}

async function showParts(pnc) {
  if (!activeDiagram || !pnc) return;
  const run = ++partsRun;
  const generic = browseOwner === 'generic';
  const dialog = $('parts-dialog');
  $('callout').value = pnc;
  for (const marker of $('overlays').children) marker.setAttribute('aria-pressed', String(marker.dataset.pnc === pnc));
  if (!dialog.open) {
    partsPosition = { position:pagePosition(), diagramRun };
    dialog.showModal();
  }
  $('parts').replaceChildren(node('p', 'Looking up PNC ' + pnc + '…'));
  try {
    const result = await get(generic ? '/api/generic/parts' : '/api/parts', { ...routeParams(), pnc });
    if (run === partsRun) {
      if (generic) renderGenericParts(result);
      else renderParts(result);
    }
  } catch (error) {
    if (run === partsRun) $('parts').replaceChildren(node('p', error.message));
  }
}

$('vehicle').addEventListener('change', () => showVehicle());
// Browse navigation also moves focus after a tap or swipe to preserve the reading order.
document.addEventListener('pointerdown', () => {
  document.documentElement.classList.add('pointer-navigation');
}, {capture:true, passive:true});
document.addEventListener('keydown', () => {
  document.documentElement.classList.remove('pointer-navigation');
}, {capture:true});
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
$('back-to-diagrams').addEventListener('click', backFromDiagram);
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
  resetCatalogueView();
  data = undefined;
  updateSaveButton();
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
  if (browseOwner === 'vehicles') resetCatalogueView();
  data = undefined;
  updateSaveButton();
  $('vehicle-panel').hidden = true;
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

async function loadGenericModels() {
  if (genericModels) return;
  $('generic-status').textContent = 'Loading models…';
  const pendingModels = get('/api/generic/models');
  genericModels = pendingModels;
  try {
    const models = await pendingModels;
    if (genericModels !== pendingModels) return;
    genericModels = new Set(models);
    const vehicles = [...new Set(vehicleEntries.filter(entry => genericModels.has(entry.model)).map(entry => entry.vehicle))].sort();
    options($('generic-vehicle'), [['', 'Choose vehicle'], ...vehicles.map(name => [name, name])]);
    $('generic-vehicle').disabled = !vehicles.length;
    $('generic-status').textContent = vehicles.length ? '' : 'No models are available in the illustration companion.';
  } catch (error) {
    if (genericModels !== pendingModels) return;
    genericModels = undefined;
    $('generic-status').textContent = error.message;
  }
}

function clearGenericResult() {
  genericRun++;
  genericResult = undefined;
  genericScope = undefined;
  $('generic-summary').replaceChildren();
  $('generic-model-results').replaceChildren();
  $('generic-model-results').hidden = true;
  if (browseOwner === 'generic') resetCatalogueView();
  $('generic-status').textContent = '';
}

function genericSelection() {
  return {
    vehicleName: $('generic-vehicle').value, subVehicle: $('generic-sub-vehicle').value,
    year: $('generic-year').value, model: $('generic-model').value,
    classification: $('generic-classification').value,
  };
}

function genericMatches({vehicleName, subVehicle, year, model, includeShared}) {
  return matchingVehicleEntries({vehicle:vehicleName,subVehicle,year,model,includeShared})
    .filter(entry => genericModels instanceof Set && genericModels.has(entry.model));
}

function setGenericChoices(field, choices) {
  const select = $('generic-' + field);
  const previous = select.value;
  options(select, [['', 'Any'], ...choices.map(value => [value,value])]);
  if (choices.includes(previous)) select.value = previous;
  select.disabled = !choices.length;
}

function updateGenericFilters(changed) {
  const vehicleName = $('generic-vehicle').value;
  const siblings = genericMatches({vehicleName,includeShared:true});
  if (changed === 'vehicle') {
    setGenericChoices('sub-vehicle', [...new Set(siblings.map(row => row.subVehicle).filter(Boolean))].sort());
  }
  const {subVehicle} = genericSelection();
  $('generic-shared-note').hidden = Boolean(subVehicle) || !siblings.some(row => row.shared);
  const entries = genericMatches({vehicleName,subVehicle});
  if (changed !== 'year') setGenericChoices('year', availableYears(entries));
  const models = genericMatches({vehicleName,subVehicle,year:$('generic-year').value});
  setGenericChoices('model', [...new Set(models.map(row => row.model))].sort());
  refreshGenericSearch();
}

async function refreshGenericSearch({reloadClassifications = true} = {}) {
  clearGenericResult();
  const run = genericRun;
  if (reloadClassifications && !(await loadGenericClassifications())) return;
  if (run === genericRun && genericSearchStarted && !$('generic-submit').disabled) showGenericResults();
}

async function loadGenericClassifications() {
  const select = $('generic-classification');
  const previous = select.value;
  select.disabled = true;
  genericClassificationModels.clear();
  const selection = genericSelection();
  $('generic-submit').disabled = $('generic-model').disabled;
  if ($('generic-model').disabled) {
    options(select, [['', 'Any']]);
    return true;
  }
  const run = genericRun;
  $('generic-submit').disabled = true;
  $('generic-status').textContent = 'Loading classifications…';
  try {
    const choices = await get('/api/generic/classifications', selection);
    if (run !== genericRun) return false;
    genericClassificationModels = new Map(choices.map(([code, , models]) => [code, models]));
    options($('generic-classification'), [['', 'Any'], ...choices]);
    if (choices.some(([code]) => code === previous)) select.value = previous;
    $('generic-classification').disabled = !choices.length;
    $('generic-status').textContent = '';
    return true;
  } catch (error) {
    if (run === genericRun) {
      options(select, [['', 'Any']]);
      $('generic-status').textContent = 'Could not load classifications. Choose Browse selection to search all classifications.';
    }
    return false;
  } finally {
    if (run === genericRun) $('generic-submit').disabled = false;
  }
}

$('generic-form').addEventListener('reset', event => {
  event.preventDefault();
  genericSearchStarted = false;
  $('generic-vehicle').value = '';
  updateGenericFilters('vehicle');
});
for (const field of ['vehicle', 'sub-vehicle', 'year']) {
  $('generic-' + field).addEventListener('change', () => updateGenericFilters(field));
}
$('generic-model').addEventListener('change', () => refreshGenericSearch());
$('generic-classification').addEventListener('change', () => refreshGenericSearch({reloadClassifications:false}));

async function openGenericCatalogue(selection, {position = true} = {}) {
  const run = ++genericRun;
  genericResult = undefined;
  if (browseOwner === 'generic') resetCatalogueView();
  $('generic-status').textContent = 'Loading catalogue…';
  try {
    const result = await get('/api/generic/browse', selection);
    if (run !== genericRun) return;
    genericResult = result;
    genericScope = selection;
    $('generic-status').textContent = result.routes.length ? '' :
      'No diagrams match the selected filters for ' + selection.model + '.';
    if (browseOwner === 'generic' && result.routes.length) {
      $('workspace').hidden = false;
      showCategories({position:position && !$('panel-generic').hidden});
    }
  } catch (error) {
    if (run === genericRun) $('generic-status').textContent = error.message;
  }
}

$('generic-form').addEventListener('submit', event => {
  event.preventDefault();
  if ($('generic-submit').disabled) return;
  genericSearchStarted = true;
  clearGenericResult();
  showGenericResults({position:true});
});

function showGenericResults({position = false} = {}) {
  const selection = genericSelection();
  const classificationLabel = selection.classification && $('generic-classification').selectedOptions[0].textContent;
  const identity = [selection.vehicleName, selection.subVehicle, selection.model]
    .filter((value, index, values) => value && values.indexOf(value) === index).join(' · ');
  const summary = $('generic-summary');
  summary.append(node('p', identity));
  if (selection.year) summary.append(node('p', 'Year · ' + selection.year));
  if (classificationLabel) summary.append(node('p', 'Classification · ' + classificationLabel));
  if (selection.model) {
    openGenericCatalogue(selection, {position});
    return;
  }
  const models = selection.classification
    ? genericClassificationModels.get(selection.classification) ?? []
    : [...new Set(genericMatches(selection).map(row => row.model))].sort();
  const results = $('generic-model-results');
  for (const model of models) {
    const button = node('button', model);
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      for (const choice of results.children) choice.setAttribute('aria-pressed', String(choice === button));
      openGenericCatalogue({...selection, model});
    });
    results.append(button);
  }
  results.hidden = !models.length;
}

let partSearchRun = 0;
function renderPartSearch(result, run) {
  const section = $('find-part-results');
  section.replaceChildren();
  if (!result.found) {
    $('find-part-status').textContent = 'No exact part number match for ' + result.partNumber + '.';
    return;
  }
  const models = new Set(result.partApplications.map(row => row.model_context).filter(Boolean));
  const truncated = result.partApplicationsTruncated;
  $('find-part-status').textContent = 'Catalogue evidence found for ' + result.partNumber + (models.size ? ' · ' + models.size + (truncated ? '+' : '') + ' models shown' : '') + '.';
  const representative = result.partApplications[0] ?? {};
  const partName = representative.pnc_description || result.partDetails?.part_spec?.text || 'Name unavailable';
  const quantities = new Set(result.partApplications.map(row => row.quantity));
  const pncs = new Set(result.partApplications.map(row => row.pnc).filter(Boolean));
  const summary = node('article', '');
  summary.className = 'part-summary';
  const thumbnail = node('img', '');
  thumbnail.className = 'part-summary-thumbnail';
  const preview = node('div', '');
  preview.className = 'part-summary-preview';
  preview.hidden = true;
  preview.append(thumbnail);
  const identity = node('div', '');
  identity.className = 'part-summary-identity';
  identity.append(node('p', 'Part number: ' + result.partNumber));
  const pncLabel = pncs.size > 1 ? 'PNCs: ' : 'PNC: ';
  const pncValues = [...pncs];
  identity.append(node('p', pncLabel + (pncValues.length ? pncValues.join(', ') + (truncated ? '…' : '') : '—')));
  identity.append(node('p', 'Part name: ' + partName));
  const partSpec = result.partDetails?.part_spec?.text?.trim();
  if (partSpec && partSpec !== partName) identity.append(node('p', 'Part spec: ' + partSpec));
  const add = addPartButton({number:result.partNumber, name:partName,
    pnc:!truncated && pncs.size === 1 ? representative.pnc : undefined,
    context:!truncated && models.size === 1 ? representative.model_context : '',
    catalogueQty:!truncated && quantities.size === 1 ? representative.quantity : undefined,
    spec:result.partDetails?.part_spec?.text,
  });
  if (add) identity.append(add);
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
  for (const [key, label] of [['remarks', 'Remarks'], ['color', 'Colour']]) {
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
  if (result.partApplications.length) {
    const byModel = new Map();
    for (const row of result.partApplications) {
      const model = row.model_context || 'Model not recorded';
      if (!byModel.has(model)) byModel.set(model, []);
      byModel.get(model).push(row);
    }
    for (const [model, rows] of byModel) {
      const first = rows[0];
      const vehicle = vehicleEntries.find(entry => entry.model === model && entry.catalogue === first.catalogue);
      const modelName = vehicle?.subVehicle || vehicle?.vehicle;
      const modelLabel = [model, modelName && modelName !== model ? modelName : ''].filter(Boolean).join(' · ');
      const modelDetails = node('details', '');
      modelDetails.className = 'part-model-details';
      const modelSummary = node('summary', modelLabel);
      modelSummary.append(node('span', rows.length + (rows.length === 1 ? ' entry' : ' entries')));
      modelDetails.append(modelSummary);
      const entries = node('div', '');
      entries.className = 'part-entry-list';
      const heading = node('div', '');
      heading.className = 'part-entry-heading';
      for (const label of ['Classification', 'Production date', 'Option / Qty']) heading.append(node('span', label));
      entries.append(heading);
      for (const row of rows) {
        const entry = node('div', '');
        entry.className = 'part-entry-row';
        const classifications = node('div', '');
        classifications.className = 'part-classifications';
        const values = Array.isArray(row.classifications) ? row.classifications : [];
        if (!values.length) classifications.append(node('span', 'Any'));
        for (const item of values) {
          if (!item?.code) continue;
          const classification = node('details', '');
          classification.className = 'part-classification';
          classification.append(node('summary', item.code));
          classification.addEventListener('toggle', () => {
            if (!classification.open) return;
            for (const popup of detailSection.querySelectorAll('.part-classification[open]')) {
              if (popup !== classification) popup.open = false;
            }
          });
          if (item.name) {
            const name = node('span', '');
            name.className = 'part-classification-name';
            name.append(node('strong', item.code), document.createTextNode(item.name));
            classification.append(name);
          }
          classifications.append(classification);
        }
        const date = node('span', row.start_date || row.end_date
          ? [row.start_date, row.end_date].filter(Boolean).join('–')
          : 'Dates not listed');
        date.className = 'part-entry-date';
        const option = node('span', row.opc || '');
        option.className = 'part-entry-option';
        if (row.quantity) option.append(node('small', 'Qty ' + row.quantity));
        entry.append(classifications, date, option);
        entries.append(entry);
      }
      modelDetails.append(entries);
      detailSection.append(modelDetails);
    }
    if (truncated) detailSection.append(node('p', 'Showing the first 500 catalogue entries.'));
  }
  detailSection.append(node('p', 'These are catalogue records from the chassis data pack. They are not chassis-specific fitment confirmation; stored replacement references do not prove interchangeability.'));
  if (!result.partApplications.length) return;
  const isCurrent = () => run === partSearchRun && thumbnail.isConnected;
  get('/api/part-thumbnail', {partNumber:result.partNumber}).then(async asset => {
    if (!asset || !isCurrent()) return;
    thumbnail.alt = 'Subgroup ' + asset.group + '-' + asset.subgroup + ' illustration';
    await loadImage(thumbnail, asset.id, isCurrent);
    if (!isCurrent()) return;
    await thumbnail.decode();
    if (isCurrent()) preview.hidden = false;
  }).catch(() => { if (isCurrent()) releaseImage(thumbnail); });
}

function clearPartSearchResults() {
  const results = $('find-part-results');
  for (const image of results.querySelectorAll('img')) releaseImage(image);
  results.replaceChildren();
}

$('find-part-form').addEventListener('reset', () => {
  partSearchRun++;
  $('find-part-status').textContent = '';
  clearPartSearchResults();
});

$('find-part-form').addEventListener('submit', async event => {
  event.preventDefault();
  const run = ++partSearchRun;
  const partNumber = $('find-part-number').value.trim();
  $('find-part-status').textContent = 'Searching by part number…';
  clearPartSearchResults();
  try {
    const result = await get('/api/find-part', {partNumber});
    if (run === partSearchRun) renderPartSearch(result, run);
  } catch (error) {
    if (run === partSearchRun) $('find-part-status').textContent = error.message;
  }
});

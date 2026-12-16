import {get,loadImage,releaseImage} from './browser.js';
import {availableYears, matchingVehicleEntries, vehicleEntries} from './vehicle-name-filters.mjs';
import {setAppearance} from '../appearance.js';
import {initDataPackSettings} from './settings-data-packs.js';
import {initPartsList} from './parts-list.js';
import {initBrowseCatalogue, pagePosition, restorePage} from './browse-catalogue.js';
import {createApplicableModels} from './applicable-models.js';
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

let data, vehicleIndex = 0, searchRun = 0;
let browseOwner = 'vehicles', genericResult, genericScope, genericRun = 0, genericModels;
let genericSearchStarted = false;
let genericClassificationModels = new Map();
const catalogue = initBrowseCatalogue({
  currentBrowseVehicle,
  loadDiagram: index => get('/api/diagram', routeParams(index)),
  loadParts: loadPncParts,
  addPartButton,
});

function currentBrowseVehicle() {
  return browseOwner === 'generic' ? genericResult : data?.vehicles[vehicleIndex];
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
  if (!$('settings-page').hidden) showSettings(false, {fromSearchTab:true});
  const changed = selected.getAttribute('aria-selected') !== 'true';
  const changesCatalogue = name !== 'find-part' && name !== browseOwner;
  if (changesCatalogue) catalogue.reset();
  for (const tab of searchTabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !active;
  }
  if (changesCatalogue) {
    browseOwner = name;
    catalogue.mount($(selected.getAttribute('aria-controls')));
    catalogue.show({position:false});
  }
  if (name === 'generic') loadGenericModels();
  if (changed) window.scrollTo({top:0, behavior:'instant'});
  if (focus) selected.focus({preventScroll:true});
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
  const showingSearch = !showingSettings && !needsDataPacks;
  $('search-page').hidden = !showingSearch;
  $('search-tabs').hidden = needsDataPacks;
  $('welcome-page').hidden = showingSettings || !needsDataPacks;
}

function showSettings(open, {openMainPack = false, fromSearchTab = false} = {}) {
  if (open) settingsReturnPosition = pagePosition();
  $('settings-page').hidden = !open;
  renderHome();
  $('open-settings').setAttribute('aria-expanded', String(open));
  if (open) {
    void refreshPackStatus();
    window.scrollTo({top:0, behavior:'instant'});
    if (openMainPack) {
      const pack = $('main-pack-settings');
      pack.open = true;
      pack.querySelector('summary').focus();
    } else {
      $('settings-title').focus({preventScroll:true});
    }
  } else {
    if (!fromSearchTab) $('open-settings').focus({preventScroll:true});
    restorePage(settingsReturnPosition);
  }
}

$('open-settings').addEventListener('click', () => showSettings($('settings-page').hidden));
$('welcome-data-pack').addEventListener('click', () => showSettings(true, {openMainPack:true}));

for (const choice of $('appearance-mode').querySelectorAll('input')) {
  choice.checked = choice.value === document.documentElement.dataset.appearance;
  choice.addEventListener('change', () => {
    if (choice.checked) setAppearance(choice.value);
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
  if (browseOwner === 'vehicles') catalogue.show({fromSavedVehicle});
}

function routeParams(index) {
  if (browseOwner === 'generic') {
    return {...genericScope, model:genericResult.model, classification:genericResult.classification, route:index};
  }
  return { chassis: data.chassis, vehicle: vehicleIndex, route: index };
}

function vehiclePncView(result, chassis) {
  const view = result.presentation;
  const status = {
    review_alternatives: 'Review alternatives',
    no_candidate_under_supported_rules: 'No candidate under supported rules',
    unresolved_no_candidate: 'Unresolved lookup',
    vehicle_not_found: 'Vehicle not found', ambiguous_vehicle: 'Ambiguous vehicle',
  };
  const messages = [];
  if (view.status !== 'single_candidate') messages.push(status[view.status] ?? view.status);
  const blockers = [...new Set([...view.blockers, ...view.baseline_blockers])];
  if (blockers.length) messages.push('Open conditions: ' + blockers.join(', '));
  const parts = view.physical_rows.map(part => ({
    ...part,
    applications: [{
      classifications: part.source_row?.physical?.classifications,
      opc: part.opc,
      start_date: part.start_date,
      end_date: part.end_date,
    }],
  }));
  return {...result, parts, messages, context:[result.model, chassis].filter(Boolean).join(' · ')};
}

function genericPncView({model, classification, year, pnc, partName, rows}) {
  const messages = !rows.length ? [classification || year ? 'No catalogue part records match the selected filters.' :
    'No catalogue part records for this model and subgroup.'] : [];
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
  return {model, pnc, partName, parts, messages, context:[model, classification, year].filter(Boolean).join(' · ')};
}

async function loadPncParts(index, pnc) {
  const generic = browseOwner === 'generic';
  const params = {...routeParams(index), pnc};
  const chassis = data?.chassis;
  const result = await get(generic ? '/api/generic/parts' : '/api/parts', params);
  return generic ? genericPncView(result) : vehiclePncView(result, chassis);
}

$('vehicle').addEventListener('change', () => showVehicle());
// Browse navigation also moves focus after a tap or swipe to preserve the reading order.
document.addEventListener('pointerdown', () => {
  document.documentElement.classList.add('pointer-navigation');
}, {capture:true, passive:true});
document.addEventListener('keydown', () => {
  document.documentElement.classList.remove('pointer-navigation');
}, {capture:true});
$('search').addEventListener('submit', event => {
  event.preventDefault();
  findChassis($('chassis').value.trim());
});
$('clear-chassis').addEventListener('click', () => {
  searchRun++;
  $('chassis').value = '';
  $('saved-chassis').value = '';
  closeVehicleEditor();
  catalogue.reset();
  data = undefined;
  updateSaveButton();
  $('vehicle').replaceChildren();
  $('vehicle-choice').hidden = true;
  $('vehicle-panel').hidden = true;
  $('summary').textContent = '';
  $('status').textContent = '';
  $('saved-status').textContent = '';
});

async function findChassis(chassis, {fromSavedVehicle = false} = {}) {
  const run = ++searchRun;
  if (!fromSavedVehicle) $('saved-chassis').value = '';
  closeVehicleEditor();
  if (browseOwner === 'vehicles') catalogue.reset();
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
  if (browseOwner === 'generic') catalogue.reset();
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
  if (changed === 'vehicle') {
    setGenericChoices('year', availableYears(genericMatches({vehicleName,includeShared:true})));
  }
  const year = $('generic-year').value;
  const siblings = genericMatches({vehicleName,year,includeShared:true});
  setGenericChoices('sub-vehicle', [...new Set(siblings.map(row => row.subVehicle).filter(Boolean))].sort());
  const {subVehicle} = genericSelection();
  $('generic-shared-note').hidden = Boolean(subVehicle) || !siblings.some(row => row.shared);
  const models = genericMatches({vehicleName,subVehicle,year});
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
  if (browseOwner === 'generic') catalogue.reset();
  $('generic-status').textContent = 'Loading catalogue…';
  try {
    const result = await get('/api/generic/browse', selection);
    if (run !== genericRun) return;
    genericResult = result;
    genericScope = selection;
    $('generic-status').textContent = result.routes.length ? '' :
      'No diagrams match the selected filters for ' + selection.model + '.';
    if (browseOwner === 'generic' && result.routes.length) {
      catalogue.show({position:position && !$('panel-generic').hidden});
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
const findPartForm = $('find-part-form');
const findPartInput = $('find-part-number');
const partHistory = [];
const previousPart = node('button', '');
previousPart.type = 'button';
previousPart.hidden = true;
$('find-part-status').before(previousPart);

function updatePreviousPart() {
  const previous = partHistory.at(-1);
  previousPart.hidden = !previous;
  previousPart.textContent = previous ? '‹ Back to ' + previous.partNumber : '';
}

previousPart.addEventListener('click', () => {
  const previous = partHistory.pop();
  if (!previous) return;
  findPartInput.value = previous.partNumber;
  searchPart({openModels:previous.openModels, navigating:true});
});

function renderPartSearch(result, run, openModels, navigating) {
  const section = $('find-part-results');
  const models = new Set(result.partApplications.map(row => row.model_context).filter(Boolean));
  const truncated = result.partApplicationsTruncated;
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
  if (result.replacement && result.replacement !== result.partNumber) {
    const replacement = node('button', 'Superseded by: ');
    replacement.type = 'button';
    replacement.className = 'part-replacement';
    replacement.append(node('span', result.replacement));
    replacement.addEventListener('click', () => {
      partHistory.push({partNumber:result.partNumber, openModels:applications.open});
      findPartInput.value = result.replacement;
      searchPart({openModels:true, navigating:true});
    });
    identity.append(replacement);
  }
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
  }, 'Add', {iconOnly:true});
  if (add) identity.append(add);
  summary.append(preview, identity);
  section.append(summary);
  const extraContent = node('div', '');
  const descriptions = result.partDetails ?? {};
  for (const [key, label] of [['remarks', 'Remarks'], ['color', 'Colour']]) {
    const value = descriptions[key]?.text;
    if (!value) continue;
    extraContent.append(node('p', label + ': ' + value));
  }
  if (result.relatedParts.length) {
    extraContent.append(node('h2', 'Related part records'));
    const list = document.createElement('ul');
    for (const item of result.relatedParts) list.append(node('li', (item.part_number ?? 'Unknown number') + ' · ' + item.relation));
    extraContent.append(list);
  }
  const applications = createApplicableModels({result, extraContent});
  applications.open = openModels;
  section.append(applications);
  if (navigating) {
    summary.tabIndex = -1;
    summary.focus({preventScroll:true});
    summary.scrollIntoView({block:'nearest'});
  }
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

function resetPartSearch() {
  partSearchRun++;
  partHistory.length = 0;
  updatePreviousPart();
  $('find-part-status').textContent = '';
  clearPartSearchResults();
  findPartInput.value = '';
}

findPartForm.addEventListener('reset', event => {
  event.preventDefault();
  resetPartSearch();
});

async function loadPartSpecs(query, run) {
  const {groups} = await get('/api/find-part-spec', {query});
  if (run !== partSearchRun) return;
  const section = $('find-part-results');
  const status = $('find-part-status');
  const hasExactMatch = section.childElementCount > 0;
  if (!groups.length) {
    status.textContent = hasExactMatch ? '' : 'No matching part number or spec for ' + query + '.';
    return;
  }
  const results = document.createDocumentFragment();
  if (hasExactMatch) {
    const heading = node('h2', 'Matching Part Specs');
    heading.className = 'part-spec-heading';
    results.append(heading);
  }
  let partCount = 0;
  for (const {spec, parts} of groups) {
    const group = node('details', '');
    group.className = 'part-spec-group';
    const summary = node('summary', '');
    summary.append(node('strong', spec), node('span', parts.length + (parts.length === 1 ? ' part' : ' parts')));
    group.append(summary);
    group.addEventListener('toggle', function showParts() {
      if (!group.open) return;
      group.removeEventListener('toggle', showParts);
      const partRows = document.createDocumentFragment();
      for (const {partNumber, partName} of parts) {
        const part = node('article', '');
        part.className = 'part-spec-result';
        part.append(node('h2', partNumber), node('p', partName || 'Name unavailable'));
        if (/^[A-Z0-9]{1,17}$/.test(partNumber)) part.append(createApplicableModels({partNumber}));
        partRows.append(part);
      }
      group.append(partRows);
    });
    results.append(group);
    partCount += parts.length;
  }
  section.append(results);
  status.textContent = groups.length + (groups.length === 1 ? ' spec' : ' specs') + ' · '
    + partCount + (partCount === 1 ? ' part number found.' : ' part numbers found.');
}

findPartForm.addEventListener('submit', event => {
  event.preventDefault();
  searchPart();
});

async function searchPart({openModels = false, navigating = false} = {}) {
  if (!navigating) partHistory.length = 0;
  updatePreviousPart();
  const run = ++partSearchRun;
  const query = findPartInput.value.trim();
  const status = $('find-part-status');
  clearPartSearchResults();
  if (!query) {
    status.textContent = 'Enter a part number or spec.';
    return;
  }
  status.textContent = 'Searching…';
  try {
    if (/^[A-Z0-9]{1,17}$/i.test(query)) {
      const result = await get('/api/find-part', {partNumber:query});
      if (run !== partSearchRun) return;
      if (result.found) renderPartSearch(result, run, openModels, navigating);
      if (partHistory.length) {
        status.textContent = result.found ? '' : 'Replacement part ' + query + ' was not found in this catalogue.';
        return;
      }
    }
    await loadPartSpecs(query, run);
  } catch (error) {
    if (run === partSearchRun) status.textContent = error.message;
  }
}

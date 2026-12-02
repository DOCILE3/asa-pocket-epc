import {get,loadImage,releaseImage} from './browser.js';
const $ = id => document.getElementById(id);
const node = (tag, label) => Object.assign(document.createElement(tag), { textContent: label });

let data, vehicleIndex = 0, routeIndex, activeDiagram;
let searchRun = 0, diagramRun = 0, partsRun = 0, thumbnailRun = 0;
let savedVehicles = [], savedVehiclesReady = false, editingChassis;
const savedVehicleLimit = 8;

function options(select, entries) {
  select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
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
  const sorted = [...savedVehicles].sort((a, b) => a.nickname.localeCompare(b.nickname));
  options(select, [
    ['', sorted.length ? `Choose a saved vehicle (${sorted.length}/${savedVehicleLimit})` : 'No saved vehicles yet'],
    ...sorted.map(({ chassis, nickname }) => [chassis, !nickname || nickname === chassis ? chassis : `${nickname} · ${chassis}`]),
  ]);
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
  if (!event.target.value) return;
  $('chassis').value = event.target.value;
  event.target.value = '';
  $('search').requestSubmit();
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
  routeIndex = undefined; activeDiagram = undefined;
  for (const id of ['stage', 'parts', 'callout', 'callout-label']) $(id).hidden = true;
  releaseImage($('diagram'));
  $('overlays').replaceChildren();
  $('diagram-title').textContent = 'Diagram';
  $('diagram-status').textContent = 'Select a diagram to begin.';
}

function showVehicle() {
  resetDiagram();
  vehicleIndex = Number($('vehicle').value);
  const v = data.vehicles[vehicleIndex];
  $('summary').textContent = [v.model, v.specification.classification, v.catalogue, 'Disc ' + v.disc].filter(Boolean).join(' · ');
  $('workspace').hidden = !v.routes.length;
  $('status').textContent = v.routes.length ? ''
    : v.catalogue ? 'No diagram routes matched the experimental browse rules.' : 'A unique catalogue could not be selected for this vehicle.';
  const groups = new Map(v.routes.map(r => [r.group, [r.group, [r.group, r.groupName].filter(Boolean).join(' · ')]]));
  options($('group'), [...groups.values()]);
  showGroup();
}

function showGroup() {
  const routes = data.vehicles[vehicleIndex].routes.filter(r => r.group === $('group').value);
  const subgroups = new Map(routes.map(r => [r.subgroup, [r.subgroup, [r.subgroup, r.subgroupName].filter(Boolean).join(' · ')]]));
  options($('subgroup'), [...subgroups.values()]);
  showRoutes();
}

function showRoutes() {
  resetDiagram();
  let thumbnail;
  $('routes').replaceChildren();
  data.vehicles[vehicleIndex].routes.forEach((route, index) => {
    if (route.group !== $('group').value || route.subgroup !== $('subgroup').value) return;
    thumbnail ??= route.thumbnail;
    const button = node('button', route.illustration + (route.available ? '' : ' · Image unavailable'));
    button.dataset.index = index;
    button.disabled = !route.available;
    button.addEventListener('click', () => showDiagram(index));
    $('routes').append(button);
  });
  const run=++thumbnailRun;
  const img=$('thumbnail');
  img.hidden=true;
  releaseImage(img);
  if(thumbnail)loadImage(img,thumbnail,()=>run===thumbnailRun)
    .then(()=>{if(run===thumbnailRun)img.hidden=false;})
    .catch(()=>{if(run===thumbnailRun)img.hidden=true;});
}

function routeParams(index = routeIndex) {
  return { chassis: data.chassis, vehicle: vehicleIndex, route: index };
}

async function showDiagram(index) {
  resetDiagram();
  const run = diagramRun;
  const route = data.vehicles[vehicleIndex].routes[index];
  routeIndex = index;
  $('diagram-title').textContent = route.illustration;
  $('diagram-status').textContent = 'Loading diagram…';
  for (const button of $('routes').children) button.setAttribute('aria-pressed', String(Number(button.dataset.index) === index));
  try {
    const diagram = await get('/api/diagram', routeParams(index));
    if (run !== diagramRun) return;
    activeDiagram = diagram;
    $('diagram').width = diagram.width;
    $('diagram').height = diagram.height;
    $('diagram').alt = 'Parts diagram ' + route.illustration;
    await loadImage($('diagram'),diagram.illustration_id,()=>run===diagramRun);
    if(run!==diagramRun)return;
    $('stage').hidden = false;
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
  } catch (error) {
    if (run === diagramRun) $('diagram-status').textContent = error.message;
  }
}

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
  $('parts').hidden = false;
  $('parts').replaceChildren(node('p', 'Looking up PNC ' + pnc + '…'));
  try {
    const result = await get('/api/parts', { ...routeParams(), pnc });
    if (run === partsRun) renderParts(result);
  } catch (error) {
    if (run === partsRun) $('parts').replaceChildren(node('p', error.message));
  }
}

$('vehicle').addEventListener('change', showVehicle);
$('group').addEventListener('change', showGroup);
$('subgroup').addEventListener('change', showRoutes);
$('callout').addEventListener('change', event => showParts(event.target.value));
$('search').addEventListener('submit', async event => {
  event.preventDefault();
  const run = ++searchRun;
  closeVehicleEditor();
  resetDiagram();
  thumbnailRun++;
  releaseImage($('thumbnail'));
  $('vehicle-panel').hidden = $('workspace').hidden = true;
  $('status').textContent = 'Searching for chassis…';
  try {
    const result = await get('/api/browse', { chassis: $('chassis').value.trim() });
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
    showVehicle();
  } catch (error) {
    if (run === searchRun) $('status').textContent = error.message;
  }
});

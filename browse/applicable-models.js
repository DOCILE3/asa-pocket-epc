import {get} from './browser.js';
import {vehicleEntries} from './vehicle-name-filters.mjs';

const node = (tag, text) => Object.assign(document.createElement(tag), {textContent: text});
let nextModelGroup = 0;

document.addEventListener('click', event => {
  for (const popup of document.querySelectorAll('.part-option-code[open]')) {
    if (!popup.contains(event.target)) popup.open = false;
  }
});

function createCodePopup(card, code, name, isOption = false) {
  const popup = node('details', '');
  popup.className = isOption ? 'part-classification part-option-code' : 'part-classification';
  const summary = node('summary', code);
  popup.append(summary);
  popup.addEventListener('toggle', () => {
    if (!popup.open) return;
    const popupScope = card.closest('dialog') ?? card;
    for (const other of popupScope.querySelectorAll('.part-classification[open]')) {
      if (other !== popup) other.open = false;
    }
  });
  if (name) {
    const label = node('span', '');
    label.className = 'part-classification-name';
    label.append(node('strong', code), document.createTextNode(name));
    popup.append(label);
  }
  if (isOption) popup.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !popup.open) return;
    event.preventDefault();
    event.stopPropagation();
    popup.open = false;
    summary.focus();
  });
  return popup;
}

export function createApplicableModels({result, partNumber, currentModel, extraContent}) {
  const card = node('details', '');
  card.className = 'part-applicable-details';
  const summary = node('summary', 'Applicable Models');
  const count = node('span', '');
  summary.append(count);
  const content = node('div', '');
  content.className = 'part-detail-content';
  if (extraContent) content.append(extraContent);
  const detailSection = node('div', '');
  detailSection.setAttribute('aria-live', 'polite');
  content.append(detailSection);
  card.append(summary, content);

  if (result) {
    renderApplications(card, detailSection, count, result, currentModel);
  } else {
    let loading = false;
    let loaded = false;
    card.addEventListener('toggle', async () => {
      if (!card.open || loading || loaded) return;
      loading = true;
      detailSection.replaceChildren(node('p', 'Loading applicable models…'));
      try {
        const response = await get('/api/find-part', {partNumber});
        if (!card.isConnected) return;
        renderApplications(card, detailSection, count, response, currentModel);
        loaded = true;
      } catch {
        detailSection.replaceChildren(node('p', 'Could not load applicable models. Close and reopen to retry.'));
      } finally {
        loading = false;
      }
    });
  }
  return card;
}

function renderApplications(card, detailSection, count, result, currentModel) {
  const applications = result.partApplications ?? [];
  const groups = groupApplications(applications);
  const modelCount = groups.filter(group => group.model).length;
  count.textContent = modelCount + (modelCount === 1 ? ' model' : ' models');
  detailSection.replaceChildren();
  if (!applications.length) {
    detailSection.append(node('p', 'No applicable models found.'));
    return;
  }
  const groupName = 'applicable-models-' + ++nextModelGroup;
  if (currentModel) groups.sort((a, b) => Number(b.model === currentModel) - Number(a.model === currentModel));
  const filters = [];
  if (modelCount > 20) {
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'part-model-search';
    search.placeholder = 'Search model name or code';
    search.setAttribute('aria-label', search.placeholder);
    search.autocomplete = 'off';
    search.spellcheck = false;
    const empty = node('p', 'No matching models.');
    empty.hidden = true;
    search.addEventListener('input', () => {
      const query = search.value.trim().toLowerCase();
      let matches = 0;
      for (const {details, label} of filters) {
        details.hidden = !label.includes(query);
        if (!details.hidden) matches++;
      }
      empty.hidden = matches > 0;
    });
    detailSection.append(search, empty);
  }
  for (const {model, modelName, rows} of groups) {
    const modelDetails = node('details', '');
    modelDetails.className = 'part-model-details';
    modelDetails.setAttribute('name', groupName);
    const modelSummary = node('summary', '');
    const modelLabel = node('span', '');
    modelLabel.className = 'part-model-label';
    modelLabel.append(node('strong', model || 'Model not recorded'));
    if (modelName && modelName !== model) modelLabel.append(node('span', modelName));
    const entryCount = node('span', rows.length + (rows.length === 1 ? ' entry' : ' entries'));
    entryCount.className = 'part-model-count';
    modelSummary.append(modelLabel, entryCount);
    modelDetails.append(modelSummary);
    filters.push({details:modelDetails, label:[model, modelName].join(' ').toLowerCase()});
    modelDetails.addEventListener('toggle', function showEntries() {
      if (!modelDetails.open) return;
      modelDetails.removeEventListener('toggle', showEntries);
      modelDetails.append(createModelEntries(card, rows));
    });
    detailSection.append(modelDetails);
  }
}

function createModelEntries(card, rows) {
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
      classifications.append(createCodePopup(card, item.code, item.name));
    }
    const date = node('span', row.start_date || row.end_date
      ? [row.start_date, row.end_date].filter(Boolean).join('–')
      : 'Dates not listed');
    date.className = 'part-entry-date';
    const option = node('div', '');
    option.className = 'part-entry-option';
    if (row.opc) option.append(row.option_name
      ? createCodePopup(card, row.opc, row.option_name, true)
      : node('span', row.opc));
    if (row.quantity) option.append(node('small', 'Qty ' + row.quantity));
    entry.append(classifications, date, option);
    entries.append(entry);
  }
  return entries;
}

function groupApplications(applications) {
  const groups = new Map();
  const entriesByScope = new Map();
  for (const row of applications) {
    const models = row.shared_applicable_models ?? [row.applicable_model ?? row.model_context];
    const classifications = (row.classifications ?? []).filter(item => item?.code);
    for (const model of models) {
      const scope = JSON.stringify([model, row.catalogue]);
      if (!entriesByScope.has(scope)) {
        entriesByScope.set(scope, vehicleEntries.filter(entry => entry.model === model && entry.catalogue === row.catalogue));
      }
      const candidates = entriesByScope.get(scope);
      if (!classifications.length) addRow(model, row, [], candidates);
      for (const item of classifications) {
        addRow(model, row, [item], candidates.filter(entry => !entry.classes || entry.classes.includes(item.code)));
      }
    }
  }
  return [...groups.values()].map(({model, modelName, rows}) => ({model, modelName, rows:[...rows.values()]}));

  function addRow(model, row, classifications, candidates) {
    const labels = new Set(candidates.map(({vehicle, subVehicle}) =>
      subVehicle === 'Sedan' ? vehicle + ' Sedan' : subVehicle || vehicle));
    const modelName = labels.size === 1 ? labels.values().next().value : '';
    const key = JSON.stringify([model, modelName]);
    if (!groups.has(key)) groups.set(key, {model, modelName, rows:new Map()});
    const rows = groups.get(key).rows;
    if (rows.has(row)) rows.get(row).classifications.push(...classifications);
    else rows.set(row, {...row, classifications});
  }
}

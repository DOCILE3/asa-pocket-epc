import {get} from './browser.js';
import {vehicleEntries} from './vehicle-name-filters.mjs';

const node = (tag, text) => Object.assign(document.createElement(tag), {textContent: text});
let nextModelGroup = 0;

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
  const truncated = result.partApplicationsTruncated;
  const applications = result.partApplications ?? [];
  const modelCount = new Set(applications.map(row => row.model_context).filter(Boolean)).size;
  count.textContent = modelCount + (truncated ? '+' : '') + (modelCount === 1 && !truncated ? ' model' : ' models');
  detailSection.replaceChildren();
  if (!applications.length) {
    detailSection.append(node('p', 'No applicable models found.'));
    return;
  }
  const byModel = new Map();
  for (const row of applications) {
    const model = row.model_context || 'Model not recorded';
    if (!byModel.has(model)) byModel.set(model, []);
    byModel.get(model).push(row);
  }
  const groups = [...byModel];
  const groupName = 'applicable-models-' + ++nextModelGroup;
  if (currentModel) groups.sort(([a], [b]) => Number(b === currentModel) - Number(a === currentModel));
  for (const [model, rows] of groups) {
    const first = rows[0];
    const vehicle = vehicleEntries.find(entry => entry.model === model && entry.catalogue === first.catalogue);
    const modelName = vehicle?.subVehicle || vehicle?.vehicle;
    const modelDetails = node('details', '');
    modelDetails.className = 'part-model-details';
    modelDetails.setAttribute('name', groupName);
    const modelSummary = node('summary', '');
    const modelLabel = node('span', '');
    modelLabel.className = 'part-model-label';
    modelLabel.append(node('strong', model));
    if (modelName && modelName !== model) modelLabel.append(node('span', modelName));
    const entryCount = node('span', rows.length + (rows.length === 1 ? ' entry' : ' entries'));
    entryCount.className = 'part-model-count';
    modelSummary.append(modelLabel, entryCount);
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
          const popupScope = card.closest('dialog') ?? card;
          for (const popup of popupScope.querySelectorAll('.part-classification[open]')) {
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

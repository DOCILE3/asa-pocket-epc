import {createApplicableModels} from './applicable-models.js';

const node = (tag, label) => Object.assign(document.createElement(tag), {textContent:label});

export function initPncPopup({dialog, section, addPartButton, onOpen, onClose}) {
  let request = 0;
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    request++;
    onClose();
  });

  return {
    close() {
      request++;
      dialog.close();
    },
    async show(pnc, load) {
      const run = ++request;
      if (!dialog.open) {
        onOpen();
        dialog.showModal();
      }
      section.replaceChildren(node('p', 'Looking up PNC ' + pnc + '…'));
      try {
        const view = await load();
        if (run !== request || !dialog.open) return;
        const {model, pnc, partName, parts, messages, context} = view;
        renderPartHeading(section, view);
        for (const message of messages) section.append(node('p', message));
        if (parts.length) appendPartTable(section, parts, {name:partName, pnc, model, context}, addPartButton);
      } catch (error) {
        if (run === request && dialog.open) section.replaceChildren(node('p', error.message));
      }
    },
  };
}

function renderPartHeading(section, {model, pnc, partName}) {
  section.replaceChildren(node('h2', [model, 'PNC ' + pnc].filter(Boolean).join(' · ')));
  if (partName) {
    const name = node('p', partName);
    name.className = 'pnc-part-name';
    section.append(name);
  }
}

function appendPartTable(section, parts, identity, addPartButton) {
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
    const add = varies ? null : addPartButton(item, 'Add', {cartIcon:true});
    if (add) actionCell.append(add);
    const partNumber = String(part.display_part_number ?? '').trim();
    const hasPartNumber = /^[A-Z0-9]{1,17}$/i.test(partNumber);
    const showCatalogueRows = part.applications?.length && (varies || !hasPartNumber);
    if (showCatalogueRows || hasPartNumber) {
      const entries = node('ul', '');
      entries.className = 'pnc-applications';
      for (const application of showCatalogueRows ? part.applications : []) {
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
          }, 'Add', {cartIcon:true});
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
      const label = showCatalogueRows ? (varies ? 'Choose catalogue row' : 'Catalogue details') : 'Applicable Models';
      if (showCatalogueRows) detailCell.append(node('strong', label), entries);
      const applicableModels = hasPartNumber ? createApplicableModels({partNumber, currentModel:identity.model}) : null;
      if (applicableModels) detailCell.append(applicableModels);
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
          if (applicableModels) applicableModels.open = !detailRow.hidden && trigger === toggle;
          arrow.textContent = detailRow.hidden ? '▸' : '▾';
          for (const control of triggers) control.setAttribute('aria-expanded', String(!detailRow.hidden));
        });
      }
    }
  }
  wrap.append(table);
  section.append(wrap);
}

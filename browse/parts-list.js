const storageKey = 'asa-pocket-parts-list-v1';
const byId = id => document.getElementById(id);
const element = (tag, text) => Object.assign(document.createElement(tag), {textContent:text});

export function catalogueOrderQuantity(value) {
  const text = String(value ?? '').trim();
  const number = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(number) && number > 0 ? number : 1;
}

function readLines() {
  const lines = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  if (!Array.isArray(lines)) throw Error('Could not read the saved Parts List.');
  return lines;
}

function changeLines(change) {
  return navigator.locks.request(storageKey, () => {
    const lines = change(readLines());
    localStorage.setItem(storageKey, JSON.stringify(lines));
    return lines;
  });
}

function contextText(line) {
  return [line.context, line.pnc && 'PNC ' + line.pnc].filter(Boolean).join(' · ');
}

export function initPartsList() {
  const dialog = byId('parts-list-dialog');
  const filter = byId('parts-list-filter');
  const draft = byId('parts-list-draft');
  const sheet = byId('order-sheet');
  const status = byId('parts-list-status');
  const preview = byId('preview-order-sheet');
  let lines = [];

  function updateCount() {
    for (const count of document.querySelectorAll('[data-parts-count]')) count.textContent = lines.length;
  }

  async function updateLine(id, change) {
    try {
      lines = await changeLines(current => current.map(line => line.id === id ? {...line,...change} : line));
      updateCount();
      status.textContent = '';
    } catch {
      status.textContent = 'Could not save this change. Reopen Parts List to see the saved values.';
    }
  }

  function draftRow(line) {
    const row = element('article', '');
    row.className = 'parts-list-entry';
    const bar = element('div', '');
    bar.className = 'parts-list-line';
    const toggle = element('button', '');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', 'part-details-' + line.id);
    const identity = element('span', '');
    const name = element('span', line.name);
    name.className = 'parts-list-name';
    identity.append(element('strong', line.number), name);
    const arrow = element('span', '⌄');
    arrow.setAttribute('aria-hidden', 'true');
    toggle.append(identity, arrow);
    const qty = document.createElement('input');
    Object.assign(qty, {type:'number', inputMode:'numeric', min:'1', step:'1', value:line.orderQty, required:true});
    qty.setAttribute('aria-label', 'Order quantity for ' + line.number);
    qty.addEventListener('change', () => {
      if (!qty.validity.valid || !Number.isSafeInteger(qty.valueAsNumber)) {
        qty.value = lines.find(entry => entry.id === line.id)?.orderQty ?? line.orderQty;
        return;
      }
      updateLine(line.id, {orderQty:qty.valueAsNumber});
    });
    bar.append(toggle, qty);
    const details = element('div', '');
    details.id = 'part-details-' + line.id;
    details.className = 'parts-list-details';
    details.hidden = true;
    const notesLabel = element('label', 'Note');
    const notes = document.createElement('textarea');
    Object.assign(notes, {rows:2, maxLength:300, placeholder:'Optional', value:line.note});
    notes.addEventListener('change', () => updateLine(line.id, {note:notes.value.trim()}));
    notesLabel.append(notes);
    details.append(element('p', line.name));
    const metadata = [contextText(line), line.catalogueQty != null && 'Catalogue qty ' + line.catalogueQty, line.spec]
      .filter(Boolean);
    for (const item of metadata) details.append(element('p', item));
    const remove = element('button', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try {
        lines = await changeLines(current => current.filter(entry => entry.id !== line.id));
        updateCount();
        const next = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        renderEmpty();
        (next?.querySelector('button') ?? filter).focus({preventScroll:true});
      } catch {
        status.textContent = 'Could not remove this part. Try again.';
      } finally {
        remove.disabled = false;
      }
    });
    details.append(notesLabel, remove);
    toggle.addEventListener('click', () => {
      const open = details.hidden;
      details.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      arrow.textContent = open ? '⌃' : '⌄';
    });
    row.append(bar, details);
    return row;
  }

  function renderEmpty() {
    const empty = byId('parts-list-empty');
    empty.hidden = !!byId('parts-list-rows').children.length;
    empty.textContent = lines.length ? 'No matching parts.' : 'Your Parts List is empty.';
    preview.disabled = !lines.length;
  }

  function renderDraft() {
    const query = filter.value.trim().toLowerCase();
    const matches = lines.filter(line => [line.number,line.name,line.pnc].join(' ').toLowerCase().includes(query));
    byId('parts-list-rows').replaceChildren(...matches.map(draftRow));
    renderEmpty();
  }

  function showOrderSheet() {
    status.textContent = '';
    const rows = lines.map(line => {
      const row = element('article', '');
      row.append(element('strong', line.number), element('p', line.name), element('p', 'Order Qty ' + line.orderQty));
      for (const item of [contextText(line),line.spec,line.note].filter(Boolean)) row.append(element('p', item));
      return row;
    });
    byId('order-sheet-rows').replaceChildren(...rows);
    draft.hidden = true;
    sheet.hidden = false;
    dialog.scrollTop = 0;
    byId('back-to-parts-list').focus({preventScroll:true});
  }

  function reloadLines() {
    try {
      lines = readLines();
      updateCount();
    } catch {
      status.textContent = 'Could not open the saved Parts List.';
    }
  }

  for (const button of document.querySelectorAll('[data-open-parts-list]')) {
    button.addEventListener('click', () => {
      status.textContent = '';
      reloadLines();
      draft.hidden = false;
      sheet.hidden = true;
      renderDraft();
      dialog.showModal();
      dialog.scrollTop = 0;
    });
  }
  byId('close-parts-list').addEventListener('click', () => dialog.close());
  filter.addEventListener('input', renderDraft);
  preview.addEventListener('click', async () => {
    // Wait for quantity or note writes triggered by leaving the field.
    await navigator.locks.request(storageKey, reloadLines);
    if (dialog.open && lines.length) showOrderSheet();
  });
  byId('back-to-parts-list').addEventListener('click', () => {
    sheet.hidden = true;
    draft.hidden = false;
    renderDraft();
    preview.focus({preventScroll:true});
  });
  byId('copy-order-sheet').addEventListener('click', async () => {
    const text = lines.map(line => [line.number, line.name, 'Order Qty ' + line.orderQty,
      contextText(line), line.spec, line.note].filter(Boolean).join('\n')).join('\n\n');
    try {
      await navigator.clipboard.writeText('Order Sheet\n\n' + text);
      status.textContent = 'Order Sheet copied.';
    } catch {
      status.textContent = 'Could not copy the Order Sheet. You can still print it.';
    }
  });
  byId('print-order-sheet').addEventListener('click', () => window.print());
  window.addEventListener('storage', event => {
    if (event.key === storageKey && !dialog.open) reloadLines();
  });
  reloadLines();

  return function addPartButton(part, label = 'Add to Parts List') {
    const number = String(part.number ?? '').trim();
    if (!/^[A-Z0-9]{1,17}$/.test(number)) return null;
    const button = element('button', label);
    button.type = 'button';
    button.className = 'add-to-parts-list';
    button.setAttribute('aria-label', (label === 'Add' ? 'Add to Parts List' : label) + ' · ' + number);
    const feedback = element('span', '');
    feedback.className = 'parts-list-feedback';
    feedback.setAttribute('role', 'status');
    button.addEventListener('click', async () => {
      button.disabled = true;
      feedback.classList.remove('parts-list-error');
      try {
        const item = {...part, id:crypto.randomUUID(), number, name:part.name || 'Name unavailable',
          orderQty:catalogueOrderQuantity(part.catalogueQty), note:''};
        lines = await changeLines(current => [...current,item]);
        updateCount();
        feedback.textContent = 'Added · Order Qty ' + item.orderQty;
      } catch {
        feedback.classList.add('parts-list-error');
        feedback.textContent = 'Could not add this part. Try again.';
      } finally {
        button.disabled = false;
      }
    });
    const actions = element('div', '');
    actions.append(button,feedback);
    return actions;
  };
}

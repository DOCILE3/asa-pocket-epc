import {createApplicableModels} from './applicable-models.js';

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

function enableSwipeRemoval(track, bar, removeButton, removeLine, openReveal) {
  let gesture;
  let revealed = false;
  let suppressClick = false;
  const revealWidth = () => removeButton.offsetWidth;
  const move = distance => bar.style.setProperty('--parts-row-shift', -distance + 'px');

  function reveal(open) {
    revealed = open;
    track.toggleAttribute('data-revealed', open);
    move(open ? revealWidth() : 0);
    if (open) openReveal(closeReveal);
  }
  const closeReveal = () => reveal(false);

  bar.addEventListener('pointerdown', event => {
    suppressClick = false;
    if (!event.isPrimary || event.pointerType !== 'touch' || event.target.closest('input')) return;
    gesture = {id:event.pointerId, x:event.clientX, y:event.clientY, dragging:false};
  });
  bar.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.dragging) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { gesture = undefined; return; }
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.3 || (!revealed && dx > 0)) return;
      gesture.dragging = true;
      suppressClick = true;
      track.setAttribute('data-swiping', '');
      bar.setPointerCapture(event.pointerId);
    }
    const offset = revealed ? revealWidth() : 0;
    move(Math.min(bar.clientWidth, Math.max(0, offset - dx)));
  });
  function finish(event, cancelled) {
    if (gesture?.id !== event.pointerId) return;
    const {dragging, x} = gesture;
    gesture = undefined;
    if (!dragging) return;
    track.removeAttribute('data-swiping');
    if (cancelled) { move(revealed ? revealWidth() : 0); return; }
    const distance = x - event.clientX;
    if (distance >= Math.max(110, bar.clientWidth * .6)) {
      closeReveal();
      removeLine();
    } else if (distance >= 28) {
      reveal(true);
    } else if (distance <= -24) {
      closeReveal();
    } else {
      move(revealed ? revealWidth() : 0);
    }
  }
  bar.addEventListener('pointerup', event => finish(event, false));
  bar.addEventListener('pointercancel', event => finish(event, true));
  bar.addEventListener('click', event => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}

export function initPartsList() {
  const dialog = byId('parts-list-dialog');
  const filter = byId('parts-list-filter');
  const draft = byId('parts-list-draft');
  const sheet = byId('order-sheet');
  const status = byId('parts-list-status');
  const preview = byId('preview-order-sheet');
  let lines = [];
  let closeOpenSwipe;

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
    if (line.spec) details.append(element('p', line.spec));
    details.append(createApplicableModels({partNumber:line.number}));
    const remove = element('button', 'Remove');
    remove.type = 'button';
    const swipeRemove = element('button', 'Remove');
    swipeRemove.type = 'button';
    swipeRemove.className = 'parts-list-swipe-remove';
    swipeRemove.setAttribute('aria-label', 'Remove ' + line.number);
    async function removeLine() {
      if (remove.disabled) return;
      remove.disabled = true;
      swipeRemove.disabled = true;
      try {
        lines = await changeLines(current => current.filter(entry => entry.id !== line.id));
        updateCount();
        const next = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        renderEmpty();
        (next?.querySelector('.parts-list-line button') ?? filter).focus({preventScroll:true});
      } catch {
        status.textContent = 'Could not remove this part. Try again.';
      } finally {
        remove.disabled = false;
        swipeRemove.disabled = false;
      }
    }
    remove.addEventListener('click', removeLine);
    swipeRemove.addEventListener('click', removeLine);
    details.append(notesLabel, remove);
    toggle.addEventListener('click', () => {
      const open = details.hidden;
      details.hidden = !open;
      row.toggleAttribute('data-expanded', open);
      toggle.setAttribute('aria-expanded', String(open));
      arrow.textContent = open ? '⌃' : '⌄';
    });
    const track = element('div', '');
    track.className = 'parts-list-swipe';
    track.append(swipeRemove, bar);
    enableSwipeRemoval(track, bar, swipeRemove, removeLine, closeReveal => {
      if (closeOpenSwipe !== closeReveal) closeOpenSwipe?.();
      closeOpenSwipe = closeReveal;
    });
    row.append(track, details);
    return row;
  }

  function renderEmpty() {
    const empty = byId('parts-list-empty');
    empty.hidden = !!byId('parts-list-rows').children.length;
    empty.textContent = lines.length ? 'No matching parts.' : 'Your Parts List is empty.';
    preview.disabled = !lines.length;
  }

  function renderDraft() {
    closeOpenSwipe = undefined;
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

  return function addPartButton(part, label = 'Add to Parts List', {iconOnly = false} = {}) {
    const number = String(part.number ?? '').trim();
    if (!/^[A-Z0-9]{1,17}$/.test(number)) return null;
    const button = element('button', iconOnly ? '' : label);
    button.type = 'button';
    button.className = 'add-to-parts-list';
    button.setAttribute('aria-label', (label === 'Add' ? 'Add to Parts List' : label) + ' · ' + number);
    if (iconOnly) {
      button.title = 'Add to Parts List';
      const svgNamespace = 'http://www.w3.org/2000/svg';
      const icon = document.createElementNS(svgNamespace, 'svg');
      icon.setAttribute('width', '22');
      icon.setAttribute('height', '22');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.setAttribute('aria-hidden', 'true');
      const use = document.createElementNS(svgNamespace, 'use');
      use.setAttribute('href', '#parts-cart-icon');
      const plus = document.createElementNS(svgNamespace, 'path');
      plus.setAttribute('d', 'M10.25 11.6h6m-3-2.5v5');
      plus.setAttribute('fill', 'none');
      plus.setAttribute('stroke', 'currentColor');
      plus.setAttribute('stroke-width', '1.8');
      plus.setAttribute('stroke-linecap', 'round');
      const tick = document.createElementNS(svgNamespace, 'path');
      tick.setAttribute('d', 'M5 12l4 4L19 6');
      tick.setAttribute('fill', 'none');
      tick.setAttribute('stroke', 'currentColor');
      tick.setAttribute('stroke-width', '2.4');
      tick.setAttribute('stroke-linecap', 'round');
      tick.setAttribute('stroke-linejoin', 'round');
      tick.classList.add('add-success-tick');
      icon.append(use, plus, tick);
      button.prepend(icon);
      button.classList.add('add-with-cart');
    }
    const feedback = element('span', '');
    feedback.className = 'parts-list-feedback';
    feedback.setAttribute('role', 'status');
    let resetTick;
    button.addEventListener('click', async () => {
      button.disabled = true;
      clearTimeout(resetTick);
      button.classList.remove('add-succeeded');
      feedback.textContent = '';
      feedback.classList.remove('parts-list-error');
      try {
        const item = {...part, id:crypto.randomUUID(), number, name:part.name || 'Name unavailable',
          orderQty:catalogueOrderQuantity(part.catalogueQty), note:''};
        lines = await changeLines(current => [...current,item]);
        updateCount();
        feedback.textContent = iconOnly ? 'Part added.' : 'Added · Order Qty ' + item.orderQty;
        if (iconOnly) {
          button.classList.add('add-succeeded');
          resetTick = setTimeout(() => button.classList.remove('add-succeeded'), 1200);
        }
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

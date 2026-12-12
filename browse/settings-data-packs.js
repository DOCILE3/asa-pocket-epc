import {get} from './browser.js';
import catalogue from '../catalogue-import/manifest.mjs';
import illustrations from '../import/manifest.mjs';

const sources = {
  catalogue: {manifest:catalogue, worker:new URL('../catalogue-import/import-worker.mjs', import.meta.url)},
  illustrations: {manifest:illustrations, worker:new URL('../import/import-worker.mjs', import.meta.url)},
};
const formatSize = bytes => `${(bytes / 1048576).toFixed(0)} MiB`;

export function initDataPackSettings({onChange, onStatus}) {
  let worker, statusRun = 0;
  const packs = new Map([...document.querySelectorAll('[data-data-pack]')].map(section => [
    section.dataset.dataPack, {
      title:section.querySelector('[data-pack-title]').textContent,
      state:section.querySelector('[data-pack-state]'),
      status:section.querySelector('[data-pack-status]'),
      message:section.querySelector('[data-pack-progress]'),
      importButton:section.querySelector('[data-pack-import]'),
      removeButton:section.querySelector('[data-pack-remove]'),
      input:section.querySelector('input[type=file]'),
      progress:section.querySelector('progress'),
      hasCopy:false,
    },
  ]));

  function updateButtons() {
    for (const pack of packs.values()) {
      pack.importButton.disabled = Boolean(worker);
      pack.removeButton.disabled = Boolean(worker) || !pack.hasCopy;
    }
  }

  async function refresh() {
    if (worker) return;
    const run = ++statusRun;
    try {
      const statuses = await get('/api/data-pack-status');
      if (run !== statusRun) return;
      for (const {name, status, hasCopy, installed} of statuses) {
        const pack = packs.get(name);
        pack.state.textContent = installed ? 'Installed' : hasCopy ? 'Needs attention' : 'Not installed';
        pack.status.textContent = status;
        pack.status.hidden = false;
        if (installed) {
          const {filename, version, size} = sources[name].manifest;
          const label = document.createElement('strong');
          label.className = 'settings-pack-filename';
          label.textContent = filename;
          pack.status.prepend(label);
          pack.status.append(` · ${version} · ${formatSize(size)}`);
        }
        pack.hasCopy = hasCopy;
      }
      onStatus(statuses);
    } catch {
      if (run !== statusRun) return;
      for (const pack of packs.values()) {
        pack.state.textContent = 'Status unavailable';
        pack.status.textContent = 'Could not check storage on this device.';
        pack.status.hidden = false;
        pack.hasCopy = false;
      }
    }
    updateButtons();
  }

  function run(name, action, file) {
    if (worker) return;
    const pack = packs.get(name);
    const importing = action === 'import';
    if (!importing && !confirm(`Remove the stored ${pack.title} from this device?`)) return;
    ++statusRun;
    pack.message.textContent = importing ? 'Checking selected file…' : 'Removing data pack…';
    pack.progress.hidden = !importing;
    pack.progress.value = 0;

    function finish(message, changed = false) {
      worker?.terminate();
      worker = undefined;
      pack.message.textContent = message;
      if (changed && !importing) pack.hasCopy = false;
      updateButtons();
      void refresh();
      if (changed) onChange(action);
    }

    try {
      worker = new Worker(sources[name].worker, {type:'module'});
      updateButtons();
      worker.onmessage = ({data}) => {
        if (data.type === 'progress') {
          pack.progress.value = data.bytes;
          pack.message.textContent = `${data.phase} · ${formatSize(data.bytes)} of ${formatSize(pack.progress.max)}`;
          return;
        }
        if (data.type === 'error') {
          pack.progress.hidden = true;
          finish(data.message);
          return;
        }
        const result = data.result;
        if (!importing) {
          finish('Data pack removed.', true);
          return;
        }
        pack.progress.value = result.bytes;
        if (result.ready) finish('Data pack imported and verified.', true);
        else finish(`Import stopped at ${formatSize(result.bytes)}. Select the same file to resume.`);
      };
      worker.onerror = () => finish(importing
        ? 'Import stopped. Select the same file to resume from the last saved checkpoint.'
        : 'Could not remove the data pack. Check its storage status before trying again.');
      worker.postMessage({action, file});
    } catch {
      pack.progress.hidden = true;
      finish('Could not start the data pack operation.');
    }
  }

  for (const [name, pack] of packs) {
    pack.progress.max = sources[name].manifest.size;
    pack.importButton.addEventListener('click', () => pack.input.click());
    pack.input.addEventListener('change', () => {
      const file = pack.input.files[0];
      pack.input.value = '';
      if (file) run(name, 'import', file);
    });
    pack.removeButton.addEventListener('click', () => run(name, 'clear'));
  }
  return refresh;
}

import sqlite3InitModule from './vendor/sqlite-wasm-3.54.1/sqlite3.mjs';

const DB_PATH = '/asa-independent-test.sqlite';
const VFS_DIRECTORY = 'asa-pocket-sqlite-test';
let sqlite3;
let pool;

async function getPool() {
  if (pool) return pool;
  postMessage({ type: 'status', text: 'Starting the SQLite reader…' });
  sqlite3 = await sqlite3InitModule({
    locateFile: file => new URL(`./vendor/sqlite-wasm-3.54.1/${file}`, self.location.href).href
  });
  pool = await sqlite3.installOpfsSAHPoolVfs({
    name: 'asa-pocket-sqlite-test',
    directory: VFS_DIRECTORY,
    initialCapacity: 6,
    preserveOnInitFailure: true
  });
  return pool;
}

async function inspectNamespace() {
  if (!navigator.storage?.getDirectory) {
    throw new Error('This browser does not provide private file storage inspection.');
  }
  const root = await navigator.storage.getDirectory();
  let directory;
  try {
    directory = await root.getDirectoryHandle(VFS_DIRECTORY);
  } catch (error) {
    if (error?.name === 'NotFoundError') {
      return { exists: false, directory: VFS_DIRECTORY, fileCount: 0, totalBytes: 0, files: [] };
    }
    throw error;
  }

  const files = [];
  async function visit(handle, prefix = '') {
    for await (const entry of handle.values()) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') await visit(entry, path);
      else {
        const file = await entry.getFile();
        files.push({ path, size: file.size });
      }
    }
  }
  await visit(directory);
  return {
    exists: true,
    directory: VFS_DIRECTORY,
    fileCount: files.length,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    files
  };
}

async function removeNamespace() {
  if (pool) {
    try {
      await pool.removeVfs();
    } catch (error) {
      pool = undefined;
      sqlite3 = undefined;
      throw new Error(`Could not close the SQLite reader cleanly; no direct directory deletion was attempted. Reopen the reader and retry recovery. ${error?.message || error}`);
    }
  }
  pool = undefined;
  sqlite3 = undefined;

  if (!navigator.storage?.getDirectory) {
    throw new Error('Cannot access private file storage to remove the SQLite test directory.');
  }
  const root = await navigator.storage.getDirectory();
  try {
    await root.removeEntry(VFS_DIRECTORY, { recursive: true });
  } catch (error) {
    if (error?.name !== 'NotFoundError') {
      throw new Error(`Could not remove the isolated SQLite test directory: ${error?.message || error}`);
    }
  }
  const remaining = await inspectNamespace();
  if (remaining.exists) {
    throw new Error('The isolated SQLite test directory still exists after cleanup.');
  }
  return { removed: true, directory: VFS_DIRECTORY, existedBeforeCleanup: true };
}

function validateDatabase(poolUtil, filename) {
  postMessage({ type: 'status', text: 'Opening the SQLite database…' });
  const db = new poolUtil.OpfsSAHPoolDb(filename, 'r');
  try {
    postMessage({ type: 'status', text: 'Checking SQLite tables and required columns…' });
    const tables = db.selectValues("SELECT name FROM sqlite_master WHERE type='table'");
    if (!tables.includes('vin')) throw new Error('The database does not contain the expected vin table.');
    const columnRows = db.selectArrays('PRAGMA table_info(vin)');
    const names = columnRows.map(row => row[1]);
    for (const required of ['chassis', 'serial', 'model', 'classification']) {
      if (!names.includes(required)) throw new Error(`The vin table is missing the ${required} field.`);
    }
    return {
      userVersion: db.selectValue('PRAGMA user_version'),
      pageCount: db.selectValue('PRAGMA page_count'),
      pageSize: db.selectValue('PRAGMA page_size'),
      tableCount: tables.length,
      vinColumns: names
    };
  } finally {
    db.close();
  }
}

async function importDatabase(file) {
  if (!(file instanceof File) || !file.size) throw new Error('Choose a non-empty SQLite database file.');
  if (!/\.(sqlite|db)$/i.test(file.name)) throw new Error('Choose a .sqlite or .db file.');
  let stage = 'starting the SQLite storage reader';
  let reader;
  let bytesRead = 0;
  let lastUpdate = 0;
  try {
    const poolUtil = await getPool();
    stage = 'reading the source file and writing SQLite storage';
    reader = file.stream().getReader();
    stage = 'reading the source file and writing OPFS chunks';
    const size = await poolUtil.importDb(DB_PATH, async () => {
      const { value, done } = await reader.read();
      if (done) {
        stage = 'finishing the OPFS write and checking SQLite file size and header';
        postMessage({ type: 'status', text: 'All source bytes read; finishing the OPFS write and SQLite file checks…' });
        return undefined;
      }
      bytesRead += value.byteLength;
      const now = Date.now();
      if (now - lastUpdate > 400) {
        lastUpdate = now;
        postMessage({ type: 'progress', bytesRead, total: file.size });
      }
      return value;
    });
    stage = 'opening and checking the SQLite schema';
    postMessage({ type: 'status', text: 'OPFS write and SQLite file checks passed; opening the database…' });
    const schema = validateDatabase(poolUtil, DB_PATH);
    return { size, schema };
  } catch (error) {
    let cleanup = 'failed';
    let cleanupMessage = '';
    try {
      await removeNamespace();
      cleanup = 'completed';
    } catch (cleanupError) {
      cleanupMessage = cleanupError?.message || String(cleanupError);
    }
    const wrapped = new Error(error?.message || String(error));
    wrapped.stage = stage;
    wrapped.cleanup = cleanup;
    wrapped.cleanupMessage = cleanupMessage;
    throw wrapped;
  } finally {
    reader?.releaseLock();
  }
}

async function lookup(chassisInput) {
  const match = /^([A-Z0-9]+)-([0-9]{1,})$/i.exec(chassisInput.trim());
  if (!match) throw new Error('Enter a chassis number in the form MODEL-1234567.');
  const poolUtil = await getPool();
  const db = new poolUtil.OpfsSAHPoolDb(DB_PATH, 'r');
  try {
    const rows = db.selectObjects(
      'SELECT chassis, serial, model, classification, production_code, opc, exterior, interior FROM vin WHERE upper(chassis)=upper(?) AND upper(serial)=upper(?) LIMIT 20',
      [match[1], match[2]]
    );
    return rows;
  } finally {
    db.close();
  }
}

async function resolve(chassis, pnc) {
  const poolUtil = await getPool();
  const db = new poolUtil.OpfsSAHPoolDb(DB_PATH, 'r');
  try {
    const { ASAResolver } = await import('./resolver-v098c-orchestrator.js');
    const resolver = new ASAResolver(db);
    const result = await resolver.resolve({ chassis, pnc });
    if (result.confirmed_parts?.length) throw new Error('Experimental resolver returned a prohibited confirmed-parts result.');
    return result;
  } finally {
    db.close();
  }
}

async function removeDatabase() {
  const before = await inspectNamespace();
  const result = await removeNamespace();
  return { ...result, existedBeforeCleanup: before.exists };
}

onmessage = async event => {
  const { id, action, file, chassis, pnc } = event.data || {};
  try {
    let result;
    if (action === 'import') result = await importDatabase(file);
    else if (action === 'inspect') result = await inspectNamespace();
    else if (action === 'lookup') result = await lookup(chassis);
    else if (action === 'resolve') result = await resolve(chassis, pnc);
    else if (action === 'remove') result = await removeDatabase();
    else throw new Error('Unknown SQLite reader action.');
    postMessage({ type: 'result', id, result });
  } catch (error) {
    postMessage({
      type: 'error', id,
      message: error?.message || String(error),
      stage: error?.stage || '',
      cleanup: error?.cleanup || '',
      cleanupMessage: error?.cleanupMessage || ''
    });
  }
};

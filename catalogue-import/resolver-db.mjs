let active;

export function useDatabase(db) { active = db; }

export class DatabaseSync {
  constructor(name) {
    if (name !== 'stored-catalogue' || !active) throw Error('The stored catalogue is not open.');
    this.db = active;
  }

  exec(sql) { this.db.exec(sql); }
  close() { /* The worker owns the OPFS handle and SQLite connection. */ }
  prepare(sql) {
    const all = (...bind) => this.db.exec({sql,bind,rowMode:'object',returnValue:'resultRows'});
    return {all, get:(...bind)=>all(...bind)[0]};
  }
}

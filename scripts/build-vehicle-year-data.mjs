import { writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import vehicleRows from '../browse/vehicle-name-data-v1.mjs';
import { catalogueYear, lastCatalogueYear, overlapsYear } from '../browse/catalogue-dates.mjs';

const input = process.argv[2];
if (!input) throw new Error('Supply the path to ASA_Independent_v0.09.5.sqlite.');

const db = new DatabaseSync(input, {readOnly:true});
const applications = db.prepare(`SELECT DISTINCT start_date, end_date, classifications_json
  FROM catalogue_record WHERE catalogue=? AND model_context=? AND part_number IS NOT NULL`);
const coverage = new Map();

try {
  for (const [, , catalogue, model, start, end] of vehicleRows) {
    const key = catalogue + '/' + model;
    if (coverage.has(key)) continue;
    const years = Array.from({length:(end ? catalogueYear(end) : lastCatalogueYear) - catalogueYear(start) + 1},
      (_, index) => catalogueYear(start) + index);
    const modelYears = new Set();
    const classYears = new Map();

    for (const row of applications.all(catalogue, model)) {
      const matching = years.filter(year => overlapsYear(year, row.start_date, row.end_date));
      for (const year of matching) modelYears.add(year);
      for (const code of JSON.parse(row.classifications_json ?? 'null') ?? []) {
        if (!classYears.has(code)) classYears.set(code, new Set());
        for (const year of matching) classYears.get(code).add(year);
      }
    }

    const modelCoverage = modelYears.size && modelYears.size < years.length
      ? years.filter(year => modelYears.has(year)) : null;
    const classCoverage = [...classYears]
      .filter(([, matching]) => matching.size && matching.size < modelYears.size)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, matching]) => [code, years.filter(year => matching.has(year))]);
    coverage.set(key, [modelCoverage, classCoverage]);
  }
} finally {
  db.close();
}

const rows = [...coverage].filter(([, [years, classes]]) => years || classes.length)
  .sort(([a], [b]) => a.localeCompare(b)).map(row => '  ' + JSON.stringify(row) + ',');
writeFileSync(new URL('../browse/vehicle-year-data-v1.mjs', import.meta.url),
  '// Generated from v0.09.5 part application dates by scripts/build-vehicle-year-data.mjs.\n' +
  '// Entries hold catalogue/model, model years, and narrower years for explicitly coded classes.\n' +
  'export default new Map([\n' + rows.join('\n') + '\n]);\n');

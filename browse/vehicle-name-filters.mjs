import rows from './vehicle-name-data-v1.mjs';
import {blockIndex} from '../catalogue-import/vendor/applicability.js';

// The installed route inventory covers the 2008 DATA1 edition.
const lastCatalogueYear = 2008;
export const vehicleEntries = rows.map(([vehicle, subVehicle, catalogue, model, start, end, classes]) =>
  ({vehicle, subVehicle, catalogue, model, start, end, classes}));

export function catalogueYear(value) {
  return Math.floor(value / 1000);
}

export function overlapsYear(year, start, end) {
  if (!year) return true;
  const from = blockIndex(start);
  const to = blockIndex(end);
  if (from !== null && to !== null && from > to) return true;
  return (from === null || catalogueYear(start) <= Number(year)) &&
    (to === null || catalogueYear(end) >= Number(year));
}

export function matchingVehicleEntries({vehicle, subVehicle, year, model}) {
  return vehicleEntries.filter(row => row.vehicle === vehicle &&
    (!subVehicle || row.subVehicle === subVehicle) &&
    (!model || row.model === model) && overlapsYear(year, row.start, row.end));
}

export function availableYears(entries) {
  const years = new Set();
  for (const {start, end} of entries) {
    for (let year = catalogueYear(start); year <= (end ? catalogueYear(end) : lastCatalogueYear); year++) {
      years.add(year);
    }
  }
  return [...years].sort((a,b) => b-a).map(String);
}

export function catalogueScope(selection) {
  const catalogues = new Map();
  for (const {catalogue, classes} of matchingVehicleEntries(selection)) {
    const current = catalogues.get(catalogue);
    if (current === null) continue;
    catalogues.set(catalogue, classes ? [...new Set([...(current ?? []), ...classes])] : null);
  }
  return catalogues;
}

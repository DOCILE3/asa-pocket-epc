import rows from './vehicle-name-data-v1.mjs';
import yearCoverage from './vehicle-year-data-v1.mjs';
import {catalogueYear, lastCatalogueYear, overlapsYear} from './catalogue-dates.mjs';

const vehicleFamilies = new Map([
  ['Debonair V', ['Debonair']],
  ['Grandis', ['Chariot']],
  ['Lancer,Lancer Cedia', ['Lancer']],
  ['Strada<MMTH>', ['Strada']],
]);
const sharedFamilies = new Map([
  ['Galant/Aspire', ['Galant']],
  ['Galant/Eterna Sigma Hardtop', ['Galant', 'Eterna']],
  ['Galant/Eterna/Emeraude', ['Galant', 'Eterna']],
  ['Lancer/Mirage', ['Lancer', 'Mirage']],
  ['Mirage Sedan,Lancer Fiore', ['Lancer', 'Mirage']],
  ['Mirage/Lancer Van/Wagon', ['Lancer', 'Mirage']],
]);
const familyBases = new Set(['Debonair', 'Strada']);

export const vehicleEntries = rows.flatMap(([name, subVehicle, catalogue, model, start, end, classes]) => {
  const shared = sharedFamilies.has(name);
  const families = sharedFamilies.get(name) ?? vehicleFamilies.get(name) ?? [name];
  const label = families[0] !== name || familyBases.has(name) ? name : subVehicle;
  return families.map(vehicle => ({vehicle, subVehicle:label, catalogue, model, start, end, classes, shared}));
});

function modelYears({catalogue, model}) {
  return yearCoverage.get(catalogue + '/' + model)?.[0];
}

export function classificationMatchesYear(catalogue, model, classification, year) {
  if (!year) return true;
  const classes = yearCoverage.get(catalogue + '/' + model)?.[1];
  const entry = classes?.find(([code]) => code === classification);
  return !entry || entry[1].includes(Number(year));
}

function entryMatchesYear(entry, year) {
  const {catalogue, model, start, end, classes} = entry;
  return overlapsYear(year, start, end) &&
    (modelYears(entry)?.includes(Number(year)) ?? true) &&
    (!classes || classes.some(code => classificationMatchesYear(catalogue, model, code, year)));
}

export function matchingVehicleEntries({vehicle, subVehicle, year, model, includeShared = false}) {
  return vehicleEntries.filter(row => row.vehicle === vehicle &&
    (subVehicle ? row.subVehicle === subVehicle : includeShared || !row.shared) &&
    (!model || row.model === model) && (!year || entryMatchesYear(row, year)));
}

export function availableYears(entries) {
  const years = new Set();
  for (const entry of entries) {
    const {start, end} = entry;
    for (let year = catalogueYear(start); year <= (end ? catalogueYear(end) : lastCatalogueYear); year++) {
      if (entryMatchesYear(entry, year)) years.add(year);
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

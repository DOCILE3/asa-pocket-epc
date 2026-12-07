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
  ['Mirage Sedan,Lancer Fiore', ['Lancer', 'Mirage']],
  ['Mirage/Lancer Van/Wagon', ['Lancer', 'Mirage']],
]);
const familyBases = new Set(['Debonair', 'Strada']);

// Exact Japanese ASA VINFO classifications, ordered Lancer then Mirage.
const lancerMirageSedans = new Map([
  ['A0168006A/CB1A', [['SFM','SFM4','SKH2','SKJ','SKM','SNH2','SNJ'], ['PKH2','PKJ','PNH2','PNJ']]],
  ['A0168006A/CB2A', [['SNHE','SNHE2','SNUE','SRHE'], ['PNHE','PNHE2','PNUE','PRHE']]],
  ['A0168006A/CB3A', [
    ['SNHD','SNHD2','SNHD3','SNHD4','SNHD5','SNHM','SNHM3','SNPM','SNUD','SRHD','SRHD2','SRHD3','SRHD5','SRHM','SRHM3','SRPM','SRUD'],
    ['PNHD','PNHD2','PNHD3','PNHD5','PNHM','PNHM3','PNPM','PNUD','PRHD','PRHD2','PRHD3','PRHD5','PRHM','PRHM3','PRPM','PRUD'],
  ]],
  ['A0168006A/CB4A', [['SNHH','SNHW','SRHH'], ['PNGH','PNHH','PNHW','PRGH','PRHH']]],
  ['A0168006A/CB6A', [['SNHM','SNHM3','SNPM','SRHM','SRHM3','SRPM','SRPM2'], ['PNHM','PNHM3','PNPM','PRHM','PRHM3','PRPM','PRPM2']]],
  ['A0168006A/CB7A', [['SNHT','SRHT'], ['PNHT','PRHT']]],
  ['A0168006A/CB8A', [['SNHT','SNHT2','SRHT','SRHT2'], ['PNHT','PNHT2','PRHT','PRHT2']]],
  ['A0168006A/CD3A', [['SNHD','SNHD2','SRHD','SRHD2'], ['PNHD','PNHD2','PRHD','PRHD2']]],
  ['A0168006A/CD5A', [['SNDF','SNDF4','SNGF','SRGF'], []]],
  ['A0168006A/CD7A', [['SNHT','SRHT'], ['PNHT','PRHT']]],
  ['A0168006A/CD8A', [['SNHT','SNHT2','SRHT','SRHT2'], ['PNHT','PNHT2','PRHT','PRHT2']]],
  ['A016F000A/CK1A', [['SNJE','SNME','SRJE','SRME'], ['PNJE','PRJE']]],
  ['A016F000A/CK2A', [
    ['SNJA','SNJM','SNPM','SNUA','SNUM','SNXM','SRJA','SRJM','SRPM','SRUA','SRUM','SRXM','SRXM2','SRXM3'],
    ['PNJA','PNJM','PNUA','PNUM','PNXM','PRJA','PRJM','PRUA','PRUM','PRXM','PRXM2','PRXM3'],
  ]],
  ['A016F000A/CK4A', [['SNHH','SNHW','SRHH','SRHW'], ['PNHH','PNHW','PRHH','PRHW']]],
  ['A016F000A/CK6A', [['SRXE'], ['PRXE']]],
  ['A016F000A/CK8A', [['SNXT','SNXT2','SRXT','SRXT2'], ['PNXT','PNXT2','PRXT','PRXT2']]],
  ['A016F000A/CM2A', [['SNXM','SNXM2','SRXM','SRXM2'], ['PNXM','PNXM2','PRXM','PRXM2']]],
  ['A016F000A/CM5A', [['SNGF','SRGF'], ['PNGF','PRGF']]],
  ['A016F000A/CM8A', [['SNXT','SRXT'], ['PNXT','PRXT']]],
]);
const drivingSchoolModels = new Set(['CB5AR', 'CB8AR', 'CK5AR', 'CK8AR']);

export const vehicleEntries = rows.flatMap(([name, subVehicle, catalogue, model, start, end, classes]) => {
  if (name === 'Lancer/Mirage') {
    const sedans = lancerMirageSedans.get(catalogue + '/' + model);
    const base = {catalogue, model, start, end};
    if (sedans) {
      return ['Lancer', 'Mirage'].map((vehicle, index) => ({
        ...base, vehicle, subVehicle:vehicle === 'Lancer' ? 'Lancer' : 'Sedan',
        classes:sedans[index], shared:false,
      })).filter(entry => entry.classes.length);
    }
    const label = drivingSchoolModels.has(model) ? 'Driving School' : name;
    return ['Lancer', 'Mirage'].map(vehicle => ({
      ...base, vehicle, subVehicle:label, classes, shared:true,
    }));
  }
  const shared = sharedFamilies.has(name);
  const families = sharedFamilies.get(name) ?? vehicleFamilies.get(name) ?? [name];
  let label = families[0] !== name || familyBases.has(name) ? name : subVehicle;
  if (name === 'Mirage' && subVehicle === 'Mirage 4Door Sedan') label = 'Sedan';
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

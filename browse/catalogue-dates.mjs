import {blockIndex} from '../catalogue-import/vendor/applicability.js';

// The installed route inventory covers the 2008 DATA1 edition.
export const lastCatalogueYear = 2008;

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

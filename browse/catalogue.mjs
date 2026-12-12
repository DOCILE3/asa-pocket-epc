import { ASAResolver } from '../catalogue-import/vendor/asa_resolver_v0_10.js';
import { SQLiteAdapter, parseChassis } from '../catalogue-import/vendor/sqlite_adapter.js';
import { lookupReplacement } from '../catalogue-import/vendor/replacement_lookup_v0_09_9f.js';
import { catalogueScope, classificationMatchesYear, matchingVehicleEntries } from './vehicle-name-filters.mjs';
import { overlapsYear } from './catalogue-dates.mjs';

const supplyLabels = new Map([
  ['NS', 'Not Supplied'],
  ['SIK', 'Supplied In Kit'],
  ['SIR', 'Supplied In Roll'],
]);

export function createCatalogue(imageDb, history, mainDb) {
  const images = {
    prepare(sql) {
      const all=(...bind)=>imageDb.exec({sql,bind,rowMode:'object',returnValue:'resultRows'});
      return {all,get:(...bind)=>all(...bind)[0]};
    },
  };
  const main='stored-catalogue';
  const resolver = new ASAResolver(main);
  const catalogue = new SQLiteAdapter(main);
  const nameQuery = images.prepare('SELECT name FROM v81_group_name WHERE model=? AND main_group=? AND subgroup=?');
  const thumbnailQuery = images.prepare('SELECT illustration_id FROM v81_subgroup_thumbnail WHERE main_group=? AND subgroup=?');
  const assetQuery = images.prepare(`SELECT a.illustration_id,p.width,p.height FROM illustration_asset a
    JOIN illustration_png p USING(illustration_id) WHERE a.disc=? AND a.path=?`);
  const pngQuery = images.prepare('SELECT png_blob FROM illustration_png WHERE illustration_id=?');
  const hotspotsQuery = images.prepare(`SELECT preview.pnc,preview.x,preview.y,preview.width,preview.height,
    preview.coordinate_layer,source.tail_hex FROM v81_hotspot_preview preview
    JOIN illustration_hotspot source USING(disc,path,offset)
    WHERE preview.disc=? AND preview.path=? ORDER BY preview.offset`);
  const recoveredRouteQuery = images.prepare(`SELECT 1 FROM v81_model_route WHERE catalogue=? AND model=?
    AND main_group=? AND subgroup=? AND illustration_id=?`);
  const recoveredHotspots = images.prepare(`SELECT pnc,x,y,width,height,'recovered_preview' AS coordinate_layer
    FROM v81_recovered_hotspot WHERE illustration_id=? ORDER BY hotspot_id`);
  const genericRoutes = images.prepare(`SELECT main_group AS "group", subgroup, illustration_id AS illustration,
    hotspot_source_status, catalogue, source_offset FROM v81_model_route WHERE model=? ORDER BY source_order`);
  const genericAsset = images.prepare('SELECT illustration_id,width,height FROM illustration_png WHERE illustration_id=?');
  const assetLocations = images.prepare('SELECT disc,path FROM illustration_asset WHERE illustration_id=?');


  function inputError(message, status = 400) {
    return Object.assign(new Error(message), { status });
  }

  function normalize(value) {
    try { return parseChassis(value).join('-'); }
    catch { throw inputError('Enter a chassis number in CHASSIS-SERIAL form.'); }
  }

  function browse(input) {
    const chassis = normalize(input);
    if (history.has(chassis)) return history.get(chassis);
    // The adapter still evaluates the vehicle and group rules with an empty PNC.
    // No real PNC is selected until the user picks a hotspot.
    const exact = catalogue.lookup(chassis, '');
    const vehicles = exact.vehicles.map(entry => {
      const { disc, specification } = entry.vehicle;
      const model = specification.model;
      const selected = entry.catalogue.selected;
      const classification = specification.classification;
      const labels = selected && classification ? classificationLabels(model, selected).get(classification) : null;
      const classificationDescription = labels?.length === 1 ? labels[0].slice(classification.length + 1) : '';
      const routes = [];
      if (selected && entry.browsing) {
        const seen = new Set();
        for (const row of entry.browsing.group_tables.BGROUP) {
          if (!row.selected) continue;
          const { main: group, sub: subgroup } = row.context;
          const illustration = row.physical.illustration;
          const key = JSON.stringify([group, subgroup, illustration]);
          if (seen.has(key)) continue;
          seen.add(key);
          const path = `/M00/ILLUST/${illustration.slice(0, 3)}/${illustration}.TIF;1`;
          const asset = assetQuery.get(disc, path);
          const recovered = !asset && illustration === '116_220F00069T' &&
            Boolean(recoveredRouteQuery.get(selected, model, group, subgroup, illustration));
          routes.push({
            disc, path, illustration, group, subgroup,
            groupName: nameQuery.get(model, group, '')?.name ?? '',
            subgroupName: nameQuery.get(model, group, subgroup)?.name ?? '',
            thumbnail: thumbnailQuery.get(group, subgroup)?.illustration_id ?? null,
            available: Boolean(asset) || recovered,
            recovered,
          });
        }
      }
      return { disc, model, specification, classificationDescription,
        catalogue: selected, catalogueOptions: entry.catalogue.matches,
        referenceStatus: entry.vehicle.reference_status, routes };
    });
    const result = { chassis, vehicles };
    if (history.size >= 16) history.delete(history.keys().next().value);
    history.set(chassis, result);
    return result;
  }

  function routeFor(query) {
    const result = browse(query.get('chassis'));
    const vehicle = query.get('vehicle');
    const route = query.get('route');
    if (!/^\d+$/.test(vehicle ?? '') || !/^\d+$/.test(route ?? '')) throw inputError('Choose a route.');
    const selected = result.vehicles[Number(vehicle)]?.routes[Number(route)];
    if (!selected?.available) throw inputError('This diagram is unavailable.', 404);
    return [result, selected];
  }

  function genericModels() {
    return images.prepare('SELECT DISTINCT model FROM v81_model_route ORDER BY model').all().map(row => row.model);
  }

  function genericSourceRoutes(model) {
    if (!/^[A-Z0-9]{1,12}$/.test(model ?? '')) throw inputError('Choose a model.');
    return genericRoutes.all(model);
  }

  function genericScope(query) {
    const model = query.get('model');
    const vehicle = query.get('vehicleName');
    const subVehicle = query.get('subVehicle') ?? '';
    const year = query.get('year') ?? '';
    if (year && !/^\d{4}$/.test(year)) throw inputError('Choose a production year.');
    const catalogues = vehicle ? catalogueScope({vehicle,subVehicle,year,model}) : null;
    if (vehicle && !catalogues.size) throw inputError('Choose a model for this vehicle and year.');
    return {vehicle, subVehicle, year, catalogues};
  }

  function genericClassifications(query) {
    const {vehicle, subVehicle, year} = genericScope(query);
    const selection = {vehicle, subVehicle, year, model:query.get('model')};
    const models = [...new Set(matchingVehicleEntries(selection).map(row => row.model))];
    if (!models.length) return [];
    const scopeByModel = new Map(models.map(model => [model, catalogueScope({...selection, model})]));
    const sources = images.prepare(`SELECT DISTINCT model, catalogue FROM v81_model_route
      WHERE model IN (SELECT value FROM json_each(?)) ORDER BY model, catalogue`).all(JSON.stringify(models));
    const choices = new Map();
    for (const {model, catalogue} of sources) {
      const scope = scopeByModel.get(model);
      if (!scope.has(catalogue)) continue;
      const allowed = scope.get(catalogue);
      for (const [code, labels] of classificationLabels(model, catalogue)) {
        if (allowed && !allowed.includes(code)) continue;
        if (!classificationMatchesYear(catalogue, model, code, year)) continue;
        if (!choices.has(code)) choices.set(code, {descriptions:new Set(), models:new Set()});
        const choice = choices.get(code);
        choice.models.add(model);
        for (const label of labels) {
          if (label !== code) choice.descriptions.add(label.slice(code.length + 1));
        }
      }
    }
    return [...choices].sort(([a], [b]) => a.localeCompare(b)).map(([code, {descriptions, models}]) =>
      [code, descriptions.size ? code + ' · ' + [...descriptions].join(' / ') : code, [...models]]);
  }

  function diagramSourceKey(group, subgroup, illustration, offset) {
    return JSON.stringify([group, subgroup, illustration, offset]);
  }

  function matchingDiagramSources(model, catalogue, classes, year) {
    // Match the original diagram record and respect any subgroup menu restriction on that disc.
    const records = mainRows(`SELECT disc, kind, main, sub, offset,
          json_extract(record_json,'$.physical.illustration') AS illustration,
          json_extract(record_json,'$.physical.start') AS start_date,
          json_extract(record_json,'$.physical.end') AS end_date,
          json_extract(record_json,'$.physical.classes') AS classifications
        FROM group_record AS g
        WHERE disc IN (SELECT disc FROM catalogue_source WHERE catalogue=?)
          AND catalogue=? AND model=? AND kind IN ('SGROUP','BGROUP')`, catalogue, catalogue, model);
    const menuKey = ({disc, main, sub}) => JSON.stringify([disc, main, sub]);
    const menu = new Map();
    const eligible = row => overlapsYear(year, row.start_date, row.end_date);
    for (const row of records) {
      row.classes = JSON.parse(row.classifications ?? '[]') ?? [];
      if (row.kind === 'SGROUP') {
        const key = menuKey(row);
        if (!menu.has(key)) menu.set(key, []);
        if (eligible(row)) menu.get(key).push(row.classes);
      }
    }
    const diagrams = new Map();
    for (const row of records) {
      if (row.kind !== 'BGROUP' || !eligible(row)) continue;
      // An absent menu record leaves the diagram eligible. With a menu record,
      // the illustration and menu must agree on at least one allowed class.
      const menuClasses = menu.get(menuKey(row));
      if (menuClasses && !menuClasses.length) continue;
      const matching = classes?.filter(code =>
        (!row.classes.length || row.classes.includes(code)) &&
        (!menuClasses || menuClasses.some(codes => !codes.length || codes.includes(code)))) ?? null;
      if (matching && !matching.length) continue;
      const key = diagramSourceKey(row.main, row.sub, row.illustration, row.offset);
      const previous = diagrams.get(key);
      diagrams.set(key, matching && previous ? [...new Set([...previous, ...matching])] : matching);
    }
    return diagrams;
  }

  function genericBrowse(model, classification = '', scope = {}) {
    const {vehicle, subVehicle, year, catalogues} = scope;
    const key = 'generic:' + JSON.stringify([model, classification, vehicle, subVehicle, year]);
    if (history.has(key)) return history.get(key);
    const sources = genericSourceRoutes(model);
    const allowed = new Map();
    for (const catalogue of new Set(sources.map(row => row.catalogue))) {
      if (catalogues && !catalogues.has(catalogue)) continue;
      let classes = catalogues?.get(catalogue) ?? null;
      if (classification) {
        if (classes && !classes.includes(classification)) continue;
        if (!classificationMatchesYear(catalogue, model, classification, year)) continue;
        if (!classificationLabels(model, catalogue).has(classification)) continue;
        classes = [classification];
      } else if (year) {
        const known = classes ?? [...classificationLabels(model, catalogue).keys()];
        const inYear = known.filter(code => classificationMatchesYear(catalogue, model, code, year));
        if (classes || inYear.length < known.length) classes = inYear;
        if (classes && !classes.length) continue;
      }
      const diagrams = classes || year ? matchingDiagramSources(model, catalogue, classes, year) : null;
      allowed.set(catalogue, {diagrams});
    }
    if (classification && !allowed.size) throw inputError('Choose a classification for this model.');
    const byDiagram = new Map();
    for (const row of sources) {
      const {group, subgroup, illustration, catalogue, source_offset: offset, hotspot_source_status: hotspotStatus} = row;
      const restriction = allowed.get(catalogue);
      const sourceKey = diagramSourceKey(group, subgroup, illustration, offset);
      if (!restriction || (restriction.diagrams && !restriction.diagrams.has(sourceKey))) continue;
      const routeKey = [group, subgroup, illustration].join('/');
      if (!byDiagram.has(routeKey)) byDiagram.set(routeKey, {
        group, subgroup, illustration, available:true,
        groupName:nameQuery.get(model, group, '')?.name ?? '',
        subgroupName:nameQuery.get(model, group, subgroup)?.name ?? '',
        thumbnail:thumbnailQuery.get(group, subgroup)?.illustration_id ?? illustration,
        sources:[],
      });
      const classes = restriction.diagrams?.get(sourceKey) ?? null;
      byDiagram.get(routeKey).sources.push({catalogue, hotspotStatus, classes});
    }
    const result = {model, classification, year, routes:[...byDiagram.values()]};
    if (history.size >= 16) history.delete(history.keys().next().value);
    history.set(key, result);
    return result;
  }

  function genericRouteFor(query) {
    const result = genericBrowse(query.get('model'), query.get('classification') ?? '', genericScope(query));
    const index = query.get('route');
    const selected = /^\d+$/.test(index ?? '') && result.routes[Number(index)];
    if (!selected) throw inputError('This diagram is unavailable.', 404);
    return [result, selected];
  }

  function mainRows(sql, ...bind) {
    return mainDb.exec({sql,bind,rowMode:'object',returnValue:'resultRows'});
  }

  function pncName(pnc) {
    return mainRows(`SELECT d.text FROM pnc pn
      JOIN description d ON d.language='GB' AND d.id=pn.description_id WHERE pn.code=?`, pnc)[0]?.text;
  }

  function classificationLabels(model, catalogue) {
    const labels = new Map();
    const entries = mainRows(`SELECT DISTINCT json_extract(item.value,'$.code') AS code, d.text
      FROM vinfo v JOIN json_each(v.record_json,'$.physical.classifications') item
      LEFT JOIN description d ON d.language='GB' AND d.id=json_extract(item.value,'$.description_id')
      WHERE v.model=? AND v.catalogue=? ORDER BY code,d.text`, model, catalogue);
    for (const {code, text} of entries) {
      if (!code) continue;
      if (!labels.has(code)) labels.set(code, []);
      if (text?.trim()) labels.get(code).push(code + ' ' + text.trim());
    }
    for (const [code, names] of labels) if (!names.length) names.push(code);
    return labels;
  }

  function genericMarkers(route) {
    if (route.sources.every(source => source.hotspotStatus === 'NO_HOTSPOT_TAG_AND_NO_BASELINE_ROWS')) return [];
    if (route.sources.some(source => source.hotspotStatus === 'SOURCE_TIFF_PRIVATE_TAG_PARSED_9_RECORDS_VISUALLY_ALIGNED')) {
      return recoveredHotspots.all(route.illustration);
    }
    const discs = new Set();
    for (const {catalogue} of route.sources) {
      for (const row of mainRows('SELECT disc FROM catalogue_source WHERE catalogue=?', catalogue)) discs.add(row.disc);
    }
    const locations = assetLocations.all(route.illustration);
    const matched = locations.filter(location => discs.has(location.disc));
    const location = matched.length === 1 ? matched[0] : locations.length === 1 ? locations[0] : null;
    return location ? hotspotsQuery.all(location.disc, location.path) : [];
  }

  function validHotspots(markers) {
    return markers.filter(row => /^[A-Z0-9]{1,7}$/.test(row.pnc ?? '') && hasHotspotRect(row));
  }

  function hasHotspotRect(row) {
    return [row.x, row.y, row.width, row.height].every(Number.isFinite) && row.width > 0 && row.height > 0;
  }

  function diagramReferences(markers, routes, selected) {
    const sourceCatalogues = new Set(selected.sources?.map(source => source.catalogue));
    const references = [];
    for (const row of markers) {
      // The two-byte source flag 02 00 identifies reference records.
      if (row.tail_hex !== '0200' || !hasHotspotRect(row)) continue;
      const code = row.pnc?.trim().match(/^(\d{2})[ -]+(\d{3})\)?$/);
      if (!code) continue;
      const [, group, subgroup] = code;
      const targets = [];
      for (const [index, route] of routes.entries()) {
        if (route === selected || !route.available || route.group !== group || route.subgroup !== subgroup) continue;
        if (route.sources && !route.sources.some(source => sourceCatalogues.has(source.catalogue))) continue;
        targets.push(index);
      }
      const {x,y,width,height} = row;
      references.push({group,subgroup,x,y,width,height,targets});
    }
    return references;
  }

  function diagram(query) {
    if (query.has('model')) {
      const [result, route] = genericRouteFor(query);
      const asset = genericAsset.get(route.illustration);
      if (!asset) throw inputError('This diagram is unavailable.', 404);
      const markers = genericMarkers(route);
      return {...asset, hotspots:validHotspots(markers),
        references:diagramReferences(markers, result.routes, route)};
    }
    const [result, selected] = routeFor(query);
    const asset = selected.recovered
      ? images.prepare('SELECT illustration_id,width,height FROM illustration_png WHERE illustration_id=?').get(selected.illustration)
      : assetQuery.get(selected.disc, selected.path);
    if (!asset) throw inputError('This diagram is unavailable.', 404);
    const markers = selected.recovered ? recoveredHotspots.all(selected.illustration) : hotspotsQuery.all(selected.disc, selected.path);
    return { ...asset, recovered: selected.recovered, hotspots:validHotspots(markers),
      references:diagramReferences(markers, result.vehicles[Number(query.get('vehicle'))].routes, selected) };
  }

  function genericParts(query) {
    const [{model, classification, year}, route] = genericRouteFor(query);
    const pnc = query.get('pnc');
    if (!validHotspots(genericMarkers(route)).some(row => row.pnc === pnc))
      throw inputError('Choose a hotspot on this diagram.');
    const rows = [];
    const catalogues = new Map();
    for (const {catalogue, classes} of route.sources) {
      const previous = catalogues.get(catalogue);
      if (previous === null) continue;
      catalogues.set(catalogue, classes ? [...new Set([...(previous ?? []), ...classes])] : null);
    }
    for (const catalogue of catalogues.keys()) {
      // Continuation rows inherit the group codes from their own model and PNC header.
      rows.push(...mainRows(`SELECT cr.catalogue,cr.part_number,cr.quantity,cr.opc,cr.start_date,cr.end_date,
        cr.supply_condition,cr.classifications_json FROM catalogue_record cr INDEXED BY cat_pnc
        LEFT JOIN catalogue_record header ON header.catalogue=cr.catalogue AND header.offset=cr.header_offset
          AND header.model_context=cr.model_context AND header.pnc=cr.pnc
        WHERE cr.catalogue=? AND cr.pnc=? AND cr.model_context=?
          AND COALESCE(cr.main_group, header.main_group)=?
          AND COALESCE(cr.sub_group, header.sub_group)=?
          AND cr.part_number IS NOT NULL ORDER BY cr.offset`,
        catalogue, pnc, model, Number(route.group), Number(route.subgroup)));
    }
    const labelsByCatalogue = new Map();
    const relationships = Object.create(null);
    const parts = [];
    for (const row of rows) {
      const {part_number:partNumber, supply_condition:supply, classifications_json:codes, ...application} = row;
      const rawClasses = JSON.parse(codes ?? '[]') ?? [];
      const allowed = catalogues.get(row.catalogue);
      const matching = allowed ? rawClasses.filter(code => allowed.includes(code)) : rawClasses;
      if (rawClasses.length && !matching.length) continue;
      if (!overlapsYear(year, row.start_date, row.end_date)) continue;
      if (!labelsByCatalogue.has(row.catalogue)) {
        labelsByCatalogue.set(row.catalogue, classificationLabels(model, row.catalogue));
      }
      const labels = labelsByCatalogue.get(row.catalogue);
      const classifications = [...new Set(matching.flatMap(code => labels.get(code) ?? [code]))];
      const masked = supply === 'NS' || partNumber === '*';
      const key = !masked && /^[A-Z0-9]{1,17}$/.test(partNumber) ? partNumber : null;
      if (key && !Object.hasOwn(relationships, key)) {
        const evidence = lookupReplacement(main, key);
        relationships[key] = evidence.status === 'not_found' ? null : evidence;
      }
      const evidence = relationships[key];
      parts.push({
        ...application,
        part_number:partNumber,
        classifications,
        display_part_number:masked ? '*' : partNumber,
        supply_label:supplyLabels.get(supply) ?? supply,
        relationship_key:key,
        immediate_replacement:evidence?.pbook_immediate ?? null,
        source_row:{pbook:evidence?.records?.[key]?.pbook},
      });
    }
    return {model, classification, year, pnc, partName:pncName(pnc), rows:parts, relationships};
  }

  function image(id) {
    if (!/^[A-Z0-9_]{1,30}$/.test(id)) throw inputError('Invalid illustration ID.');
    const png = pngQuery.get(id)?.png_blob;
    if (!png) throw inputError('Image unavailable.', 404);
    return png;
  }

  function partThumbnail(partNumber) {
    if (!/^[A-Z0-9]{1,17}$/.test(partNumber ?? '')) throw inputError('Enter an exact alphanumeric part number.');
    // Continuation records inherit the group and subgroup from their own PNC header.
    const locations = mainRows(`SELECT DISTINCT COALESCE(cr.main_group, header.main_group) AS main_group,
      COALESCE(cr.sub_group, header.sub_group) AS sub_group
      FROM catalogue_record cr
      LEFT JOIN catalogue_record header ON header.catalogue=cr.catalogue AND header.offset=cr.header_offset
        AND header.model_context=cr.model_context AND header.pnc=cr.pnc
      WHERE cr.part_number=? AND COALESCE(cr.main_group, header.main_group) IS NOT NULL
        AND COALESCE(cr.sub_group, header.sub_group) IS NOT NULL
      ORDER BY main_group, sub_group`, partNumber);
    for (const {main_group, sub_group} of locations) {
      const group = String(main_group).padStart(2,'0');
      const subgroup = String(sub_group).padStart(3,'0');
      const asset = thumbnailQuery.get(group, subgroup);
      if (asset && genericAsset.get(asset.illustration_id)) return {id:asset.illustration_id, group, subgroup};
    }
    return null;
  }

  async function resolveParts(query) {
    const [browseResult] = routeFor(query);
    const pnc = query.get('pnc');
    if (!diagram(query).hotspots.some(row => row.pnc === pnc)) throw inputError('Choose a hotspot on this diagram.');
    const result = await resolver.resolve({ chassis: browseResult.chassis, pnc });
    const model = browseResult.vehicles[Number(query.get('vehicle'))].model;
    return { version: result.version, model, pnc, partName:pncName(pnc), status: result.status,
      presentation: result.presentation_v0_10 };
  }


  return {browse,diagram,image,partThumbnail,resolveParts,genericModels,genericScope,genericClassifications,genericBrowse,genericParts};
}

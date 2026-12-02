import { ASAResolver } from '../catalogue-import/vendor/asa_resolver_v0_10.js';
import { SQLiteAdapter, parseChassis } from '../catalogue-import/vendor/sqlite_adapter.js';

export function createCatalogue(imageDb, history) {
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
  const hotspotsQuery = images.prepare(`SELECT pnc,x,y,width,height,coordinate_layer FROM v81_hotspot_preview
    WHERE disc=? AND path=? ORDER BY offset`);
  const recoveredRouteQuery = images.prepare(`SELECT 1 FROM v81_model_route WHERE catalogue=? AND model=?
    AND main_group=? AND subgroup=? AND illustration_id=?`);
  const recoveredHotspots = images.prepare(`SELECT pnc,x,y,width,height,'recovered_preview' AS coordinate_layer
    FROM v81_recovered_hotspot WHERE illustration_id=? ORDER BY hotspot_id`);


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
      return { disc, model, specification, catalogue: selected, catalogueOptions: entry.catalogue.matches,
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

  function diagram(query) {
    const [, selected] = routeFor(query);
    const asset = selected.recovered
      ? images.prepare('SELECT illustration_id,width,height FROM illustration_png WHERE illustration_id=?').get(selected.illustration)
      : assetQuery.get(selected.disc, selected.path);
    if (!asset) throw inputError('This diagram is unavailable.', 404);
    const markers = selected.recovered ? recoveredHotspots.all(selected.illustration) : hotspotsQuery.all(selected.disc, selected.path);
    const hotspots = markers.filter(row => /^[A-Z0-9]{1,7}$/.test(row.pnc ?? '') &&
      [row.x, row.y, row.width, row.height].every(Number.isFinite) && row.width > 0 && row.height > 0);
    return { ...asset, recovered: selected.recovered, hotspots };
  }

  function image(id) {
    if (!/^[A-Z0-9_]{1,30}$/.test(id)) throw inputError('Invalid illustration ID.');
    const png = pngQuery.get(id)?.png_blob;
    if (!png) throw inputError('Image unavailable.', 404);
    return png;
  }

  function subgroupThumbnail(group, subgroup) {
    if (!/^[A-Z0-9]{1,12}$/.test(group ?? '') || !/^[A-Z0-9]{1,12}$/.test(subgroup ?? ''))
      throw inputError('Invalid subgroup code.');
    return thumbnailQuery.get(group, subgroup)?.illustration_id ?? null;
  }

  async function resolveParts(query) {
    const [browseResult] = routeFor(query);
    const pnc = query.get('pnc');
    if (!diagram(query).hotspots.some(row => row.pnc === pnc)) throw inputError('Choose a hotspot on this diagram.');
    const result = await resolver.resolve({ chassis: browseResult.chassis, pnc });
    return { version: result.version, pnc, status: result.status, presentation: result.presentation_v0_10 };
  }


  return {browse,diagram,image,subgroupThumbnail,resolveParts};
}

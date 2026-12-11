import {loadImage,releaseImage} from './browser.js';
import {initPncPopup} from './pnc-popup.js';

const $ = id => document.getElementById(id);
const node = (tag, label) => Object.assign(document.createElement(tag), {textContent:label});

export function pagePosition() {
  return {left:window.scrollX, top:window.scrollY};
}

export function restorePage(position) {
  if (position) window.scrollTo({...position, behavior:'instant'});
}

export function initBrowseCatalogue({currentBrowseVehicle, loadDiagram, loadParts, addPartButton}) {
  let routeIndex, activeDiagram, diagramRun = 0, savedCatalogueScroll;
  let series = [], page = 0, returnTile, swipe, slideTimer;
  const referenceHistory = [];
  const adjacent = new Map();
  const browsePositions = new Map();
  let category, categoryTileName, subgroupPosition, partsPosition, centerOnOpen = false;

  const pncPopup = initPncPopup({
    dialog:$('parts-dialog'),
    section:$('parts'),
    addPartButton,
    onOpen() {
      partsPosition = {position:pagePosition(), diagramRun};
    },
    onClose() {
      $('callout').value = '';
      if (partsPosition?.diagramRun === diagramRun) restorePage(partsPosition.position);
      partsPosition = undefined;
    },
  });

  const categoryNames = new Map([
    ['Engine', '11 12 13 14 15 16'],
    ['PwrTrain', '21 22 23 24 25 26 27 31 33 34 35 37'],
    ['Body', '42 43 51 52 53 61 91'],
    ['Electrical', '54 55'],
  ]);

  function routesForVehicle() {
    return currentBrowseVehicle().routes;
  }

  function groupRoutes(indices, keyFor) {
    const groups = new Map();
    for (const index of indices) {
      const key = keyFor(routesForVehicle()[index]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(index);
    }
    return groups;
  }

  function resetDiagram() {
    diagramRun++;
    clearTimeout(savedCatalogueScroll);
    clearTimeout(slideTimer);
    slideTimer = undefined;
    swipe = undefined;
    $('diagram-viewer').classList.remove('sliding');
    positionSlide(0);
    routeIndex = undefined; activeDiagram = undefined;
    $('diagram-viewer').closest('.drawing').style.minHeight = '';
    for (const id of ['diagram-viewer', 'callout', 'callout-label']) $(id).hidden = true;
    pncPopup.close();
    adjacent.clear();
    releaseImage($('diagram'));
    for (const id of ['preview-previous', 'preview-next']) {
      $(id).hidden = true;
      releaseImage($(id));
    }
    $('overlays').replaceChildren();
  }

  const thumbnailObserver = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      thumbnailObserver.unobserve(target);
      if (!target.isConnected) continue;
      const img = target.querySelector('img');
      loadImage(img, img.dataset.illustration, () => img.isConnected)
        .catch(() => {});
    }
  });

  function clearTiles() {
    returnTile = undefined;
    $('browse-tiles').closest('.browse').style.removeProperty('--browse-room');
    for (const img of $('browse-tiles').querySelectorAll('img')) {
      thumbnailObserver.unobserve(img.parentElement);
      releaseImage(img);
    }
    $('browse-tiles').replaceChildren();
  }

  function addTile(label, detail, indices, open, subgroup) {
    const button = node('button', '');
    button.type = 'button';
    const title = node('strong', label);
    const thumbnail = indices.map(index => routesForVehicle()[index].thumbnail).find(Boolean);
    const preview = node('span', '');
    preview.className = 'tile-preview';
    if (thumbnail) {
      const img = node('img', '');
      img.alt = '';
      img.hidden = true;
      img.dataset.illustration = thumbnail;
      // Compact subgroup artwork encodes the printed group and subgroup in its ID.
      const compact = thumbnail.match(/^1(\d{2})_(\d{3})[A-Z0-9]*K$/);
      const matches = subgroup?.name && compact && subgroup.code === compact[1] + '-' + compact[2];
      img.addEventListener('load', () => {
        if (!img.isConnected) return;
        img.hidden = false;
        if (matches) {
          title.textContent = subgroup.name;
          img.alt = subgroup.code;
        }
      });
      img.addEventListener('error', () => {
        img.hidden = true;
        title.textContent = label;
      });
      preview.append(img);
      thumbnailObserver.observe(preview);
    }
    button.append(preview, title, node('small', detail));
    button.addEventListener('click', () => open(button));
    $('browse-tiles').append(button);
    return button;
  }

  const subgroupKey = route => route.group + '-' + route.subgroup;

  function resetCatalogueView() {
    referenceHistory.length = 0;
    resetDiagram();
    clearTiles();
    browsePositions.clear();
    category = undefined;
    categoryTileName = undefined;
    subgroupPosition = undefined;
    centerOnOpen = false;
    series = [];
    page = 0;
    $('workspace').hidden = true;
  }

  function showCategories({fromSavedVehicle = false, position = true} = {}) {
    referenceHistory.length = 0;
    resetDiagram();
    centerOnOpen = false;
    $('diagram-viewer').closest('.drawing').style.removeProperty('--center-room');
    clearTiles();
    category = undefined;
    $('workspace').querySelector('.browse').hidden = false;
    $('workspace').querySelector('.drawing').hidden = true;
    $('back-to-categories').hidden = true;
    $('browse-title').textContent = 'Browse Catalogue';
    $('browse-model').textContent = currentBrowseVehicle().model;
    const indices = routesForVehicle().map((_, index) => index);
    const categories = groupRoutes(indices, route =>
      [...categoryNames].find(([, groups]) => groups.split(' ').includes(route.group))?.[0] ?? 'Other');
    for (const name of [...categoryNames.keys(), 'Other']) {
      if (!categories.has(name)) continue;
      const members = categories.get(name);
      const count = groupRoutes(members, subgroupKey).size;
      const tile = addTile(name, count + (count === 1 ? ' subgroup' : ' subgroups'), members, () => {
        browsePositions.set(null, pagePosition());
        categoryTileName = name;
        showSubgroups(name, members);
      });
      tile.dataset.category = name;
    }
    if (!position) return;
    if (!fromSavedVehicle) {
      positionBrowse(browsePositions.get(null));
    } else if (indices.length) {
      const run = diagramRun;
      // The iPhone picker may restore the field's scroll as it dismisses.
      savedCatalogueScroll = setTimeout(() => {
        if (run === diagramRun && !category) positionBrowse(null, {focus:false});
      }, 350);
    }
  }

  function focusHeading(id) {
    $(id).focus({preventScroll:true});
    $(id).scrollIntoView({block:'start'});
  }

  function showSubgroups(name, indices) {
    category = name;
    clearTiles();
    $('back-to-categories').hidden = false;
    $('browse-title').textContent = name;
    const subgroups = groupRoutes(indices, subgroupKey);
    for (const [code, members] of [...subgroups].sort(([a], [b]) => a.localeCompare(b))) {
      const route = routesForVehicle()[members[0]];
      const name = route.subgroupName || route.groupName;
      const available = members.filter(index => routesForVehicle()[index].available)
        .sort((a, b) => routesForVehicle()[a].illustration.localeCompare(routesForVehicle()[b].illustration));
      const count = available.length;
      addTile(name ? code + ' · ' + name : code,
        count ? count + (count === 1 ? ' illustration' : ' illustrations') : 'Images unavailable', members, button => {
          if (!count) return;
          returnTile = button;
          subgroupPosition = { ...pagePosition(), tileTop:button.getBoundingClientRect().top };
          referenceHistory.length = 0;
          series = available;
          centerOnOpen = true;
          $('workspace').querySelector('.browse').hidden = true;
          $('workspace').querySelector('.drawing').hidden = false;
          showDiagram(0);
          focusHeading('diagram-title');
        }, {code,name:route.subgroupName});
      $('browse-tiles').lastElementChild.disabled = !count;
    }
    positionBrowse(browsePositions.get(name));
  }

  function positionBrowse(saved, {focus = !saved} = {}) {
    const grid = $('browse-tiles');
    const tiles = grid.children;
    const model = category ? null : $('browse-model');
    const start = (model ?? tiles[1] ?? tiles[0])?.getBoundingClientRect();
    const end = model ? start : (tiles[2] ?? tiles[1] ?? tiles[0])?.getBoundingClientRect();
    if (!start || !end) return;
    if (focus) $('browse-title').focus({preventScroll:true});
    const height = window.visualViewport?.height ?? window.innerHeight;
    const center = (Math.min(start.top, end.top) + Math.max(start.bottom, end.bottom)) / 2;
    const centered = {left:window.scrollX, top:window.scrollY + center - height / 2};
    const maxTop = document.documentElement.scrollHeight - window.innerHeight;
    const extra = Math.max(0, Math.ceil(centered.top - maxTop));
    grid.closest('.browse').style.setProperty('--browse-room', extra + 'px');
    restorePage(saved ?? centered);
  }

  function positionSlide(offset) {
    $('diagram-viewer').style.setProperty('--slide', offset + 'px');
  }

  function loadAdjacent(run) {
    for (const [offset, id] of [[-1, 'preview-previous'], [1, 'preview-next']]) {
      const index = series[page + offset];
      if (index === undefined) continue;
      const img = $(id);
      const current = () => run === diagramRun;
      loadDiagram(index).then(async diagram => {
        if (!current()) return;
        await loadImage(img, diagram.illustration_id, current);
        if (!current()) return;
        await img.decode();
        if (!current()) return;
        adjacent.set(index, {img, diagram});
        img.hidden = false;
      }).catch(() => {});
    }
  }

  async function showDiagram(nextPage, position) {
    const index = series[nextPage];
    const cached = adjacent.get(index);
    const src = cached?.img.dataset.url;
    const drawing = $('diagram-viewer').closest('.drawing');
    const height = position && drawing.getBoundingClientRect().height;
    if (src) delete cached.img.dataset.url;
    resetDiagram();
    if (height) {
      drawing.style.minHeight = height + 'px';
      restorePage(position);
    }
    page = nextPage;
    const run = diagramRun;
    const route = routesForVehicle()[index];
    routeIndex = index;
    $('diagram-title').textContent = route.subgroupName?.trim() || subgroupKey(route);
    $('back-to-diagrams').textContent = referenceHistory.length ? '‹ Back to previous diagram' : '‹ Back to subgroups';
    $('diagram-navigation').hidden = series.length < 2;
    $('diagram-count').textContent = `Diagram ${page + 1} of ${series.length}`;
    $('previous-diagram').disabled = page === 0;
    $('next-diagram').disabled = page === series.length - 1;
    $('diagram-status').textContent = 'Loading diagram…';
    try {
      const diagram = cached?.diagram ?? await loadDiagram(index);
      if (run !== diagramRun) return;
      activeDiagram = diagram;
      $('diagram').width = diagram.width;
      $('diagram').height = diagram.height;
      $('stage').style.setProperty('--fit-width', `calc(76svh * ${diagram.width / diagram.height})`);
      $('diagram').alt = 'Parts diagram ' + route.illustration;
      if (src) {
        $('diagram').dataset.url = src;
        $('diagram').src = src;
      } else {
        await loadImage($('diagram'),diagram.illustration_id,()=>run===diagramRun);
      }
      if(run!==diagramRun)return;
      $('diagram-viewer').hidden = false;
      loadAdjacent(run);
      const markers = [...(diagram.references ?? []), ...diagram.hotspots].map(h => {
        const button = node('button', '');
        button.type = 'button';
        if (h.targets) {
          const code = h.group + '-' + h.subgroup;
          const label = h.targets.length ? 'Open REF ' + code : 'REF ' + code + ' unavailable';
          button.className = 'diagram-reference';
          button.title = label;
          button.setAttribute('aria-label', label);
          button.addEventListener('click', () => followReference(h));
        } else {
          button.title = 'PNC ' + h.pnc;
          button.setAttribute('aria-label', 'Look up PNC ' + h.pnc);
          button.dataset.pnc = h.pnc;
          button.addEventListener('click', () => showParts(h.pnc));
        }
        button.style.left = h.x / diagram.width * 100 + '%';
        button.style.top = h.y / diagram.height * 100 + '%';
        button.style.width = h.width / diagram.width * 100 + '%';
        button.style.height = h.height / diagram.height * 100 + '%';
        return button;
      });
      $('overlays').replaceChildren(...markers);
      const allPncs = [...new Set(diagram.hotspots.map(h => h.pnc))].sort();
      $('callout').replaceChildren(new Option('Select a PNC', ''), ...allPncs.map(pnc => new Option(pnc, pnc)));
      $('callout').hidden = $('callout-label').hidden = !allPncs.length;
      $('diagram-status').textContent = (diagram.recovered ? 'Recovered illustration preview · ' : '') +
        (allPncs.length ? 'Select a highlighted callout or choose a PNC below.'
          : markers.length ? 'Select a highlighted reference to open its diagram.' : 'No recorded hotspots on this diagram.');
      if (centerOnOpen) {
        centerOnOpen = false;
        requestAnimationFrame(() => {
          if (run !== diagramRun) return;
          const frame = $('diagram-viewer');
          const bounds = frame.getBoundingClientRect();
          const visibleHeight = window.visualViewport?.height ?? window.innerHeight;
          const preferredTop = window.scrollY + bounds.top + (bounds.height - visibleHeight) / 2;
          const maxTop = document.documentElement.scrollHeight - window.innerHeight;
          drawing.style.setProperty('--center-room', Math.max(0, Math.ceil(preferredTop - maxTop)) + 'px');
          restorePage({left:window.scrollX, top:preferredTop});
        });
      }
    } catch (error) {
      if (run === diagramRun) $('diagram-status').textContent = error.message;
    } finally {
      if (run === diagramRun && height) {
        // Keep enough page height during loading to avoid clamping the scroll.
        // If the user moved while the image loaded, keep their newer position.
        const current = pagePosition();
        drawing.style.minHeight = '';
        restorePage(current);
      }
    }
  }

  function followReference({group, subgroup, targets}) {
    if (!targets.length) {
      $('diagram-status').textContent = 'REF ' + group + '-' + subgroup + ' is unavailable in this catalogue selection.';
      return;
    }
    referenceHistory.push({series,page,position:pagePosition()});
    adjacent.clear();
    drawingPanel.style.removeProperty('--center-room');
    series = [...targets].sort((a, b) => routesForVehicle()[a].illustration.localeCompare(routesForVehicle()[b].illustration));
    centerOnOpen = true;
    showDiagram(0);
  }

  function backFromDiagram() {
    const reference = referenceHistory.pop();
    if (reference) {
      adjacent.clear();
      series = reference.series;
      centerOnOpen = false;
      showDiagram(reference.page, reference.position);
      return;
    }
    const tile = returnTile;
    const position = subgroupPosition;
    centerOnOpen = false;
    resetDiagram();
    const run = diagramRun;
    const drawing = $('workspace').querySelector('.drawing');
    drawing.hidden = true;
    drawing.style.removeProperty('--center-room');
    $('workspace').querySelector('.browse').hidden = false;
    subgroupPosition = undefined;
    if (!position) return;
    const restoreTile = () => {
      if (run !== diagramRun || !tile?.isConnected) return;
      const top = window.scrollY + tile.getBoundingClientRect().top - position.tileTop;
      restorePage({left:position.left, top});
    };
    restoreTile();
    // Safari can finish native gesture scrolling after the view has changed.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (run !== diagramRun || !tile?.isConnected) return;
      tile.focus({preventScroll:true});
      restoreTile();
    }));
  }

  function finishSlide(offset, action) {
    const viewer = $('diagram-viewer');
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) { positionSlide(0); action?.(); return; }
    viewer.classList.add('sliding');
    positionSlide(offset);
    slideTimer = setTimeout(() => {
      slideTimer = undefined;
      viewer.classList.remove('sliding');
      positionSlide(0);
      action?.();
    }, 200);
  }

  function moveDiagram(step) {
    const next = page + step;
    if (slideTimer || next < 0 || next >= series.length) return;
    if (!$('diagram-viewer').hidden && adjacent.has(series[next])) {
      finishSlide(-step * $('diagram-viewer').clientWidth, () => showDiagram(next, pagePosition()));
    } else {
      showDiagram(next, pagePosition());
    }
  }

  const viewer = $('diagram-viewer');
  const drawingPanel = viewer.closest('.drawing');
  drawingPanel.addEventListener('touchstart', event => {
    if (slideTimer) return;
    if (event.touches.length !== 1 || (window.visualViewport?.scale ?? 1) > 1.01) {
      swipe = undefined;
      positionSlide(0);
      return;
    }
    const {clientX:x, clientY:y} = event.touches[0];
    swipe = {x, y, dx:0, horizontal:false, onImage:viewer.contains(event.target)};
  }, {passive:true});
  drawingPanel.addEventListener('touchmove', event => {
    if (!swipe || event.touches.length !== 1) return;
    const point = event.touches[0];
    const dx = point.clientX - swipe.x;
    const dy = point.clientY - swipe.y;
    if (!swipe.onImage && dx < 0) { swipe = undefined; return; }
    if (!swipe.horizontal) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { swipe = undefined; return; }
      if (Math.abs(dx) <= 10) return;
      swipe.horizontal = true;
    }
    if (event.cancelable) event.preventDefault();
    swipe.dx = dx;
    const width = viewer.clientWidth;
    const next = page + (dx > 0 ? -1 : 1);
    if (swipe.onImage) positionSlide(adjacent.has(series[next]) ? Math.max(-width, Math.min(width, dx)) : dx * 0.22);
  }, {passive:false});
  drawingPanel.addEventListener('touchend', event => {
    const gesture = swipe;
    swipe = undefined;
    if (!gesture?.horizontal) return;
    if (Math.abs(gesture.dx) < Math.min(64, drawingPanel.clientWidth / 5)) { finishSlide(0); return; }
    if (event.cancelable) event.preventDefault();
    if (gesture.dx > 0 && (page === 0 || !gesture.onImage)) { backFromDiagram(); return; }
    const next = page + (gesture.dx > 0 ? -1 : 1);
    if (next < 0 || next >= series.length) { finishSlide(0); return; }
    moveDiagram(next - page);
  }, {passive:false});
  drawingPanel.addEventListener('touchcancel', () => {
    swipe = undefined;
    positionSlide(0);
  });

  function showParts(pnc) {
    if (!activeDiagram || !pnc) return;
    $('callout').value = pnc;
    for (const marker of $('overlays').children) marker.setAttribute('aria-pressed', String(marker.dataset.pnc === pnc));
    const index = routeIndex;
    return pncPopup.show(pnc, () => loadParts(index, pnc));
  }

  for (const event of ['pointerdown', 'wheel', 'keydown']) {
    document.addEventListener(event, () => clearTimeout(savedCatalogueScroll), {passive:true});
  }
  function backToCategories() {
    if (!category) return;
    browsePositions.set(category, pagePosition());
    const position = browsePositions.get(null);
    showCategories();
    const run = diagramRun;
    const tile = [...$('browse-tiles').children].find(button => button.dataset.category === categoryTileName);
    restorePage(position);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (run !== diagramRun || category) return;
      (tile ?? $('browse-title')).focus({preventScroll:true});
      restorePage(position);
    }));
  }

  const browsePanel = $('browse-tiles').closest('.browse');
  let categorySwipe;
  browsePanel.addEventListener('touchstart', event => {
    categorySwipe = undefined;
    if (!category || event.touches.length !== 1 || (window.visualViewport?.scale ?? 1) > 1.01) return;
    const {clientX, clientY} = event.touches[0];
    categorySwipe = {x:clientX, y:clientY, horizontal:false};
  }, {passive:true});
  browsePanel.addEventListener('touchmove', event => {
    if (!categorySwipe || event.touches.length !== 1) return;
    const dx = event.touches[0].clientX - categorySwipe.x;
    const dy = Math.abs(event.touches[0].clientY - categorySwipe.y);
    if (!categorySwipe.horizontal) {
      if (dx < -10 || (dy > 10 && dy >= dx)) { categorySwipe = undefined; return; }
      if (dx <= 10 || dx < dy * 1.35) return;
      categorySwipe.horizontal = true;
    }
    if (event.cancelable) event.preventDefault();
  }, {passive:false});
  browsePanel.addEventListener('touchend', event => {
    const gesture = categorySwipe;
    categorySwipe = undefined;
    if (!gesture?.horizontal || event.touches.length) return;
    const dx = event.changedTouches[0].clientX - gesture.x;
    const dy = Math.abs(event.changedTouches[0].clientY - gesture.y);
    if (dx < 64 || dx < dy * 1.35) return;
    if (event.cancelable) event.preventDefault();
    backToCategories();
  }, {passive:false});
  browsePanel.addEventListener('touchcancel', () => { categorySwipe = undefined; });

  $('back-to-categories').addEventListener('click', backToCategories);
  $('back-to-diagrams').addEventListener('click', backFromDiagram);
  $('previous-diagram').addEventListener('click', () => moveDiagram(-1));
  $('next-diagram').addEventListener('click', () => moveDiagram(1));
  $('callout').addEventListener('change', event => showParts(event.target.value));

  return {
    mount(panel) {
      panel.append($('workspace'));
    },
    reset: resetCatalogueView,
    show({fromSavedVehicle = false, position = true} = {}) {
      browsePositions.clear();
      categoryTileName = undefined;
      subgroupPosition = undefined;
      const vehicle = currentBrowseVehicle();
      $('workspace').hidden = !vehicle?.routes.length;
      if (vehicle) showCategories({fromSavedVehicle, position});
    },
  };
}

import { renderStyledText, safeTextLink } from './rich-text.js';
import { createImageViewer, setImageLink } from './image-viewer.js';
import { programmes, indexRows } from './home-layout.js';
import { columnAlignment, columnCount, gridLayout, responsiveColumnCount, rowBlocks } from './home-grid.js?v=9';

export const textPages = [
  { id: 'info', title: 'Info' },
  { id: 'programme', title: 'Programme' },
  { id: 'index', title: 'Index' },
];

export function defaultHome() {
  return { revision: 0, starterContent: false, pages: [], extras: {}, replacements: {}, assets: {} };
}

export function availableTextPages(home) {
  return home.starterContent === false ? [] : textPages.filter(page => !home.removedPages?.includes(page.id));
}

export function orderedPages(home) {
  const remaining = new Map([...home.pages, ...availableTextPages(home)].map(page => [page.id, page]));
  const result = [];
  for (const id of home.pageOrder ?? []) {
    if (remaining.has(id)) {
      result.push(remaining.get(id));
      remaining.delete(id);
    }
  }
  return [...result, ...remaining.values()];
}

export function createHomeRenderer(doc, { editor = false } = {}) {
  const viewImage = createImageViewer(doc);
  const urls = new Map();
  const groups = new Map();
  const legacy = new Map(textPages.map(page => [page.id, doc.getElementById(page.id)]));
  const view = doc.defaultView;
  const observer = new view.ResizeObserver(entries => {
    for (const { target } of entries) {
      const group = groups.get(target);
      if (group && target.clientWidth !== group.width) layout(target, group);
    }
  });

  function layout(section, group) {
    const width = section.clientWidth;
    if (!width) return;
    group.width = width;
    const css = view.getComputedStyle(section);
    const mobile = view.matchMedia('(max-width: 600px)').matches;
    const gap = parseFloat(css.rowGap) || 0;
    const inset = { left: parseFloat(css.paddingLeft), right: parseFloat(css.paddingRight), text: parseFloat(css.columnGap) };
    const result = gridLayout(group.page, width, gap, mobile, inset, (id, textWidth) => {
      const block = group.figures.get(id);
      block.style.width = textWidth + 'px';
      return block.getBoundingClientRect().height;
    });
    const columns = mobile && section.hasAttribute('data-text-only') ? 2 : responsiveColumnCount(columnCount(group.page), mobile);
    section.style.setProperty('--columns', columns);
    section.style.height = result.height + 'px';
    section.toggleAttribute('data-empty', !group.page.rows.length);
    section.toggleAttribute('data-starts-with-text', group.page.rows[0]?.text != null);
    if (section.classList.contains('menu-canvas')) doc.documentElement.style.setProperty('--menu-height', result.height + 'px');
    section.toggleAttribute('data-ends-with-text', result.endsWithText);
    for (const photo of result.placements) {
      const figure = group.figures.get(photo.id);
      figure.dataset.column = photo.column;
      figure.dataset.after = photo.after;
      figure.dataset.track = photo.track;
      figure.style.left = photo.left + 'px';
      figure.style.width = photo.width + 'px';
      figure.style.top = photo.top + 'px';
      if (figure.classList.contains('column-text')) figure.style.textAlign = photo.alignment;
      const bitmap = figure.querySelector('img');
      if (bitmap?.srcset) bitmap.sizes = Math.ceil(photo.width) + 'px';
    }
  }
  function getUrl({ blob, url }) {
    if (url) return url;
    if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
    return urls.get(blob);
  }

  function picture(image, home, { id = image.id, className = '', sizes } = {}) {
    const figure = doc.createElement('figure');
    figure.className = ['picture', className].filter(Boolean).join(' ');
    figure.dataset.image = id;
    figure.style.setProperty('--ratio', image.ratio);

    const asset = home.assets[image.asset];
    if (asset || image.src) {
      const photo = doc.createElement('img');
      photo.alt = image.alt || '';
      photo.loading = 'lazy';
      photo.decoding = 'async';
      photo.draggable = false;
      if (asset) {
        photo.sizes = sizes || '100vw';
        photo.srcset = asset.variants.map(variant => getUrl(variant) + ' ' + variant.width + 'w').join(', ');
        photo.src = getUrl(asset.variants.at(-1));
      } else {
        photo.src = image.src;
      }
      figure.append(photo);
    } else {
      const icon = doc.createElement('span');
      icon.className = 'image-icon';
      icon.setAttribute('role', 'img');
      icon.setAttribute('aria-label', image.alt + ' 자리표시자');
      figure.append(icon);
    }
    const actions = editor ? null : home.imageActions?.[id];
    const href = actions?.linkEnabled ? safeTextLink(actions.href ?? '') : null;
    const bitmap = figure.querySelector('img');
    if (actions?.zoom && bitmap) {
      const trigger = doc.createElement('button');
      trigger.type = 'button';
      trigger.className = 'image-action image-zoom';
      trigger.setAttribute('aria-label', bitmap.alt ? 'Enlarge image: ' + bitmap.alt : 'Enlarge image');
      trigger.addEventListener('click', () => viewImage(bitmap.src, bitmap.alt, href));
      trigger.append(bitmap);
      figure.append(trigger);
    } else if (href) {
      const link = doc.createElement('a');
      link.className = 'image-action';
      setImageLink(link, href);
      link.append(...figure.children);
      figure.append(link);
    }
    return figure;
  }

  function rows(page, home, className, menu = false) {
    const section = doc.createElement('div');
    section.className = className;
    const figures = new Map();
    for (const row of page.rows) {
      for (const image of rowBlocks(row)) {
        const figure = image.kind === 'text' ? doc.createElement('div') : picture(image, home);
        if (image.kind === 'text') {
          figure.className = 'column-text';
          if (!menu) figure.dataset.text = image.id;
          const content = doc.createElement('div');
          content.className = 'column-text-body';
          renderStyledText(content, image);
          figure.append(content);
        }
        if (menu) figure.removeAttribute('data-image');
        else figure.dataset.block = image.id;
        figure.dataset.row = row.id;
        figures.set(image.id, figure);
        section.append(figure);
      }
    }
    section.toggleAttribute('data-empty', figures.size === 0);
    section.toggleAttribute('data-flush-columns', page.flushColumns === true);
    section.toggleAttribute('data-starts-with-text', page.rows[0]?.text != null);
    section.toggleAttribute('data-text-only', page.rows.length > 0 && page.rows.every(row => row.text));
    groups.set(section, { page, figures });
    observer.observe(section);
    return section;
  }

  function render(home) {
    observer.disconnect();
    groups.clear();
    const keep = new Set(Object.values(home.assets).flatMap(asset => asset.variants.map(variant => variant.blob)));
    for (const [blob, url] of urls) {
      if (!keep.has(blob)) {
        URL.revokeObjectURL(url);
        urls.delete(blob);
      }
    }
    const photos = home.pages.flatMap(page => page.rows.flatMap(row => row.images ?? []));
    const byId = new Map(photos.map(image => [image.id, image]));

    function textAlignment(id, position) {
      const columns = home.pageColumns?.[id] ?? 2;
      return columnAlignment(Math.min(columns - 1, Math.floor(position * columns)), columns,
        home.alignments?.[id]?.[columns]);
    }

    const starter = home.starterContent !== false;
    const menu = home.pages.find(page => page.id === home.menuPage && page.rows.length);
    const menuHeader = doc.querySelector('#menu-header');
    menuHeader.hidden = !menu;
    doc.querySelector('#starter-header').hidden = !starter || Boolean(menu);
    doc.querySelector('.site-footer').hidden = !starter;
    doc.querySelector('#starter-header a[href="#programme"]').hidden = !availableTextPages(home).some(page => page.id === 'programme');
    doc.body.toggleAttribute('data-empty-home', !starter && !home.pages.some(page => editor || page.rows.length));
    doc.documentElement.style.removeProperty('--menu-height');

    const withAlignments = page => ({ ...page, alignments: home.alignments?.[page.id]?.[columnCount(page)] });
    const nav = menuHeader.querySelector('nav');
    nav.replaceChildren(...(menu ? [rows(withAlignments(menu), home, 'photo-page menu-canvas', true)] : []));
    function renderCopy(element, key, fallback, position) {
      element.dataset.copy = key;
      element.dataset.copyPosition = position;
      renderStyledText(element, home.copy?.[key], fallback);
      element.hidden = !element.textContent.trim();
    }

    doc.querySelector('#programme-list').replaceChildren(...programmes.map((programme, index) => {
      const article = doc.createElement('article');
      const title = doc.createElement('h3');
      renderCopy(title, 'programme-' + index + '-title', programme.title, .75);
      const description = doc.createElement('p');
      renderCopy(description, 'programme-' + index + '-description', programme.description, .75);
      article.append(title, description);
      const id = 'programme-image-' + index;
      const image = Object.hasOwn(home.replacements, id) ? home.replacements[id] : byId.get(programme.image);
      if (image) {
        const alignment = textAlignment('programme', .75);
        const figure = picture(image, home, { id, sizes: '(max-width: 600px) 40vw, 320px' });
        figure.style.marginLeft = alignment === 'left' ? '0' : 'auto';
        figure.style.marginRight = alignment === 'right' ? '0' : 'auto';
        article.append(figure);
      }
      return article;
    }));

    doc.querySelector('#index-grid').replaceChildren(...indexRows.flatMap((pair, row) =>
      pair.map((imageId, column) => {
        const id = 'index-image-' + row + '-' + column;
        const linked = byId.get(imageId);
        const image = Object.hasOwn(home.replacements, id) ? home.replacements[id] : linked && { ...linked, ratio: '3 / 1' };
        if (!image) return doc.createElement('div');
        const figure = picture(image, home, { id, className: column ? 'index-right' : 'index-left', sizes: '26vw' });
        const alignment = textAlignment('index', column ? .75 : .25);
        figure.style.justifySelf = { left: 'start', center: 'center', right: 'end' }[alignment];
        return figure;
      })));

    for (const page of availableTextPages(home)) {
      const section = legacy.get(page.id);
      section.dataset.page = page.id;
      section.querySelector('.extra-images')?.remove();
      for (const [selector, position] of [['.left-copy', .25], ['.right-copy', .75]]) {
        const text = section.querySelector(selector);
        if (text) {
          text.style.textAlign = textAlignment(page.id, position);
          if (!text.matches('#programme-list')) renderCopy(text, page.id + '-' + position,
            position === .25 ? page.title : 'Art Education Design Lab', position);
        }
      }
      const columns = home.pageColumns?.[page.id] ?? 2;
      section.append(rows({
        columns, rows: home.extras[page.id] ?? [], alignments: home.alignments?.[page.id]?.[columns],
      }, home, 'extra-images'));
    }
    const pages = orderedPages(home).flatMap(page => {
      if (legacy.has(page.id)) return [legacy.get(page.id)];
      if (!editor && (page.id === home.menuPage || !page.rows.length)) return [];
      const section = rows(withAlignments(page), home, 'photo-page');
      section.dataset.page = page.id;
      section.id = page.id;
      return [section];
    });
    const depot = doc.getElementById('legacy-pages');
    for (const section of legacy.values()) {
      if (pages.includes(section)) continue;
      section.removeAttribute('data-page');
      depot.append(section);
    }
    doc.querySelector('#work').replaceChildren(...pages);
    render.layout();
  }

  render.layout = () => {
    for (const [section, group] of groups) layout(section, group);
  };
  return render;
}

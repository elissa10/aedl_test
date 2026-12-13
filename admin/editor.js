import { mountBookingSettings } from './booking-settings.js?v=2';
import { bindTextTools } from './text-tools.js';
import { editableMarkup } from '../rich-text.js';
import { availableTextPages, createHomeRenderer, defaultHome, orderedPages } from '../home-content.js?v=16';
import { loadHome, saveHome, saveImageAsset } from '../home-storage.js?v=4';
import { getEditorUser, signInEditor, signOutEditor } from '../db.js';
import { cloudImageLimit, optimizeImage } from './image-assets.js?v=2';
import { blockGap, columnAlignment, columnCount, imageScale, responsiveColumnCount, rowBlocks } from '../home-grid.js?v=9';
import { programmes, indexRows } from '../home-layout.js';
import { initializeSchedule } from '../booking-schedule.js';

const $ = id => document.getElementById(id);
const frame = document.createElement('iframe');
const thumbs = new Map();
const pageList = $('pages');
const alignmentMenu = $('alignments');
const library = $('library');
const files = $('files');

let home, doc, renderHome, tools, resizeHandle, caretButton, imageMenu, replaceButton;
let imageMenuOpen = false;
let activePage, editingPage, selectedImage, selectedColumn, cursor, draggedAsset, pickedAsset, replaceFromFile;
let draggedBlock, cursorBeforeDrag, textTools;
const blockDragType = 'application/x-aedl-block';
const pageDragType = 'application/x-aedl-page';
let draggedPage;
let dirty = false;
let saving = false;
let converting = false;
let statusTimer;
let bookingSettings;
let bookingOpen = false;

function showStatus(message, persistent = false) {
  clearTimeout(statusTimer);
  $('status').textContent = message;
  $('status').hidden = false;
  if (!persistent) statusTimer = setTimeout(() => { $('status').hidden = true; }, 4600);
}

function button(text, action, className) {
  const control = (className ? doc : document).createElement('button');
  control.type = 'button';
  control.textContent = text;
  if (className) control.className = className;
  control.addEventListener('click', action);
  return control;
}

function rowsFor(pageId) {
  return home.pages.find(page => page.id === pageId)?.rows ?? (home.extras[pageId] ??= []);
}

function pageColumns(id) {
  const page = home.pages.find(item => item.id === id);
  return page ? columnCount(page) : home.pageColumns?.[id] ?? 2;
}

function changeColumns(id, amount) {
  const count = Math.min(8, Math.max(1, pageColumns(id) + amount));
  if (count === pageColumns(id)) return;
  const page = home.pages.find(item => item.id === id);
  if (page) page.columns = count;
  else (home.pageColumns ??= {})[id] = count;
  cursor = null;
  selectedColumn = null;
  changed();
  redraw();
}

function findBlock(id) {
  for (const page of [...home.pages, ...availableTextPages(home)]) {
    const rows = rowsFor(page.id);
    const row = rows.find(item => rowBlocks(item).some(block => block.id === id));
    if (row) return { page, rows, row, block: rowBlocks(row).find(block => block.id === id) };
  }
  return null;
}

function pageElement(id) {
  return doc.querySelector('[data-page="' + id + '"]');
}

function imageElement(id) {
  return doc.querySelector('[data-image="' + id + '"]');
}

function blockElement(id) {
  return doc.querySelector('[data-block="' + id + '"]');
}

function updateAddTextButton() {
  const unavailable = !editingPage || !cursor || isMobile();
  $('add-text').disabled = unavailable;
  $('add-image').disabled = !editingPage || isMobile();
}

function updateSaveButton() {
  $('save').disabled = saving || (bookingOpen ? !bookingSettings?.dirty : !dirty || converting);
}

function changed() {
  dirty = true;
  updateSaveButton();
}

function clearPageDrag() {
  draggedPage = null;
  pageList.querySelector('.page-drop')?.classList.remove('page-drop');
  pageList.querySelector('.page-dragging')?.classList.remove('page-dragging');
}

function movePage(id, target, after = false) {
  if (id === target) return false;
  const current = orderedPages(home).map(page => page.id);
  if (!current.includes(id) || !current.includes(target)) return false;
  const order = current.filter(page => page !== id);
  order.splice(order.indexOf(target) + (after ? 1 : 0), 0, id);
  if (order.every((page, index) => current[index] === page)) return false;
  home.pageOrder = order;
  changed();
  redraw();
  return true;
}

function deletePage(id) {
  const order = orderedPages(home).map(page => page.id);
  const index = order.indexOf(id);
  if (index < 0) return;

  const page = home.pages.find(item => item.id === id);
  for (const row of page?.rows ?? home.extras[id] ?? []) {
    if (home.imageActions) {
      for (const image of row.images ?? []) delete home.imageActions[image.id];
    }
  }
  if (page) home.pages.splice(home.pages.indexOf(page), 1);
  else (home.removedPages ??= []).push(id);
  delete home.extras[id];
  if (home.pageColumns) delete home.pageColumns[id];
  if (home.alignments) delete home.alignments[id];
  home.pageOrder = order.filter(page => page !== id);
  if (home.menuPage === id) home.menuPage = null;
  if (activePage === id) {
    activePage = home.pageOrder[Math.min(index, home.pageOrder.length - 1)];
    editingPage = null;
    cursor = null;
    selectedColumn = null;
    selectedImage = null;
    imageMenuOpen = false;
  }
  changed();
  redraw();
  const items = $('page-items').children;
  (items[Math.min(index, items.length - 1)]?.querySelector('.page-name') ?? $('add')).focus();
}

function renderPages() {
  const pages = orderedPages(home);
  $('page-items').replaceChildren(...pages.map((page, index) => {
    const row = document.createElement('div');
    row.className = 'page-item';
    row.draggable = true;
    const grip = document.createElement('span');
    grip.className = 'page-grip';
    grip.setAttribute('aria-hidden', 'true');
    grip.textContent = '⠿';
    const item = button(page.title, () => {
      choosePage(page.id);
      togglePages(false);
      pageElement(page.id).scrollIntoView({ block: 'start' });
    });
    item.className = 'page-name';
    item.setAttribute('aria-current', String(activePage === page.id));
    item.title = 'Open page. Alt + Up or Down moves this page.';
    item.addEventListener('keydown', event => {
      if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
      const after = event.key === 'ArrowDown';
      const next = index + (after ? 1 : -1);
      const target = pages[next];
      if (!target) return;
      event.preventDefault();
      if (movePage(page.id, target.id, after)) $('page-items').children[next]?.querySelector('.page-name').focus();
    });
    const remove = button('×', () => deletePage(page.id));
    remove.className = 'page-remove';
    remove.title = 'Delete page';
    remove.setAttribute('aria-label', 'Delete ' + page.title);
    remove.addEventListener('dragstart', event => event.preventDefault());

    const lowerHalf = event => {
      const box = row.getBoundingClientRect();
      return event.clientY >= box.top + box.height / 2;
    };
    row.addEventListener('dragstart', event => {
      draggedPage = page.id;
      event.dataTransfer.setData(pageDragType, page.id);
      event.dataTransfer.effectAllowed = 'move';
      row.classList.add('page-dragging');
    });
    row.addEventListener('dragover', event => {
      pageList.querySelector('.page-drop')?.classList.remove('page-drop');
      if (!draggedPage || draggedPage === page.id) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      row.dataset.dropSide = lowerHalf(event) ? 'after' : 'before';
      row.classList.add('page-drop');
    });
    row.addEventListener('dragleave', event => {
      if (!row.contains(event.relatedTarget)) row.classList.remove('page-drop');
    });
    row.addEventListener('drop', event => {
      const id = event.dataTransfer.getData(pageDragType);
      if (!id || id !== draggedPage) return;
      event.preventDefault();
      clearPageDrag();
      movePage(id, page.id, lowerHalf(event));
    });
    row.addEventListener('dragend', clearPageDrag);
    row.append(grip, item, remove);
    return row;
  }));
}

function togglePages(open) {
  pageList.style.setProperty('--pages-left', $('pages-button').offsetLeft + 'px');
  if (open) {
    toggleAlignments(false);
    textTools?.close();
  }
  if (!open) clearPageDrag();
  pageList.hidden = !open;
  $('pages-button').setAttribute('aria-expanded', String(open));
}

function alignmentTarget() {
  if (!activePage || isMobile()) return null;
  const columns = pageColumns(activePage);
  const figure = imageElement(selectedImage);
  let column = cursor?.column ?? selectedColumn;
  if (figure?.dataset.column !== undefined) column = Number(figure.dataset.column);
  else if (figure) column = copyColumn(figure, columns);
  return Number.isInteger(column) && column < columns ? { id: activePage, columns, column }
    : columns === 1 ? { id: activePage, columns, column: 0 } : null;
}

function copyColumn(element, columns) {
  const left = element.closest('.left-copy, .index-left');
  return Math.floor((left ? .25 : .75) * columns);
}

function toggleAlignments(open) {
  const target = alignmentTarget();
  const control = $('align-button');
  control.disabled = !target;
  alignmentMenu.hidden = !open || !target;
  control.setAttribute('aria-expanded', String(!alignmentMenu.hidden));
  if (alignmentMenu.hidden) return;
  textTools?.close();

  const { id, columns, column } = target;
  const settings = home.alignments?.[id]?.[columns];
  const current = columnAlignment(column, columns, settings);
  alignmentMenu.style.setProperty('--align-left', Math.min(control.offsetLeft, document.body.clientWidth - 132) + 'px');
  alignmentMenu.replaceChildren(...['left', 'center', 'right'].map(value => {
    const option = button(value[0].toUpperCase() + value.slice(1), () => {
      home.alignments ??= {};
      const byCount = home.alignments[id] ??= {};
      (byCount[columns] ??= {})[column] = value;
      changed();
      toggleAlignments(false);
      redraw();
      (cursor ? caretButton : control).focus({ preventScroll: true });
    });
    option.setAttribute('aria-pressed', String(current === value));
    return option;
  }));
}

function choosePage(id) {
  textTools?.select(null);
  if (activePage !== id) {
    activePage = id;
    editingPage = null;
    selectedColumn = null;
    cursor = null;
  }
  selectedImage = null;
  imageMenuOpen = false;
  decorate();
}

function pageSettings(section) {
  const page = home.pages.find(item => item.id === section.dataset.page);
  if (!page) return [];
  const name = doc.createElement('input');
  name.type = 'text';
  name.value = page.title;
  name.maxLength = 80;
  name.setAttribute('aria-label', 'Page name');
  name.addEventListener('change', () => {
    page.title = name.value.trim() || page.title;
    name.value = page.title;
    changed();
    renderPages();
  });
  const menu = button('Use as Menu', () => {
    home.menuPage = home.menuPage === page.id ? null : page.id;
    changed();
    redraw();
  }, 'editor-button');
  menu.setAttribute('aria-pressed', String(home.menuPage === page.id));
  name.disabled = isMobile();
  menu.disabled = isMobile();
  return [name, menu];
}

function decorate() {
  for (const section of doc.querySelectorAll('[data-page]')) {
    const chosen = section.dataset.page === activePage;
    const editing = section.dataset.page === editingPage;
    section.classList.toggle('page-selected', chosen);
    section.classList.toggle('page-editing', editing);
    section.querySelector(':scope > .page-controls')?.remove();
    if (chosen) {
      const controls = doc.createElement('div');
      controls.className = 'page-controls';
      const edit = button('Edit Page', () => {
        editingPage = section.dataset.page;
        selectedImage = null;
        cursor = null;
        decorate();
      }, 'editor-button edit-page-button');
      edit.setAttribute('aria-pressed', String(editing));
      controls.append(edit);
      if (editing) {
        const count = pageColumns(section.dataset.page);
        const mobile = doc.defaultView.matchMedia('(max-width: 600px)').matches;
        const displayCount = mobile && section.hasAttribute('data-text-only') ? 2 : responsiveColumnCount(count, mobile);
        section.style.setProperty('--editor-columns', displayCount);
        const less = button('−', () => changeColumns(section.dataset.page, -1), 'editor-button');
        const more = button('+', () => changeColumns(section.dataset.page, 1), 'editor-button');
        less.setAttribute('aria-label', 'Remove column');
        more.setAttribute('aria-label', 'Add column');
        less.disabled = mobile || count === 1;
        more.disabled = mobile || count === 8;
        const label = doc.createElement('span');
        label.textContent = displayCount + (mobile ? ' Mobile' : '') + (displayCount === 1 ? ' Column' : ' Columns');
        controls.append(less, label, more, ...pageSettings(section));
      }
      section.prepend(controls);
    }
  }

  for (const figure of doc.querySelectorAll('[data-image]')) {
    figure.tabIndex = 0;
    figure.draggable = !isMobile() && figure.hasAttribute('data-block') &&
      figure.closest('[data-page]')?.dataset.page === editingPage;
    figure.classList.toggle('image-selected', figure.dataset.image === selectedImage);
  }
  for (const copy of doc.querySelectorAll('[data-copy]')) {
    setTextEditing(copy, !isMobile() && copy.closest('[data-page]')?.dataset.page === editingPage);
  }
  for (const text of doc.querySelectorAll('[data-text]')) {
    const editable = !isMobile() && text.closest('[data-page]')?.dataset.page === editingPage;
    const content = text.querySelector('.column-text-body');
    text.querySelector('.text-move')?.remove();
    setTextEditing(content, editable);
    if (editable) {
      const grip = doc.createElement('button');
      grip.type = 'button';
      grip.className = 'text-move editor-button';
      grip.draggable = true;
      grip.setAttribute('aria-label', 'Drag text to another column');
      grip.title = 'Drag text to another column';
      text.append(grip);
    }
  }
  renderPages();
  toggleAlignments(!alignmentMenu.hidden);
  updateImageTools();
  positionControls();
}

function setTextEditing(element, editable) {
  if (editable) {
    element.contentEditable = 'true';
    element.setAttribute('role', 'textbox');
    element.setAttribute('aria-label', 'Page text');
    element.setAttribute('aria-multiline', 'true');
  } else {
    for (const attribute of ['contenteditable', 'role', 'aria-label', 'aria-multiline']) {
      element.removeAttribute(attribute);
    }
  }
}

function textRecord(element) {
  if (!element) return null;
  if (element.dataset.copy) {
    home.copy ??= {};
    return home.copy[element.dataset.copy] ??= { html: editableMarkup(element) };
  }
  return findBlock(element.closest('[data-text]')?.dataset.text)?.block;
}

function selectedText(element) {
  selectedImage = null;
  const section = element.closest('[data-page]');
  const block = element.closest('[data-text]');
  selectedColumn = block ? Number(block.dataset.column) : copyColumn(element, pageColumns(section.dataset.page));
  cursor = null;
  for (const image of doc.querySelectorAll('.image-selected')) image.classList.remove('image-selected');
  toggleAlignments(false);
  positionControls();
}

function redraw() {
  textTools?.select(null);
  renderHome(home);
  decorate();
}

function renderLibrary() {
  const items = Object.entries(home.assets).map(([id, asset]) => {
    const thumbnail = asset.variants[0];
    if (!thumbs.has(id)) thumbs.set(id, thumbnail.url || URL.createObjectURL(thumbnail.blob));
    const thumb = button('', () => {
      pickedAsset = pickedAsset === id ? null : id;
      renderLibrary();
      if (pickedAsset) showStatus('Click an image to replace it, or click inside the page you are editing to insert it.');
    });
    thumb.draggable = true;
    thumb.title = asset.name;
    thumb.setAttribute('aria-label', asset.name);
    thumb.setAttribute('aria-pressed', String(pickedAsset === id));
    const image = document.createElement('img');
    image.src = thumbs.get(id);
    image.alt = '';
    image.draggable = false;
    thumb.append(image);
    thumb.addEventListener('dragstart', event => {
      draggedAsset = id;
      event.dataTransfer.setData('application/x-aedl-image', id);
      event.dataTransfer.effectAllowed = 'copy';
    });
    thumb.addEventListener('dragend', clearDrop);
    return thumb;
  });
  if (!items.length) {
    const empty = document.createElement('p');
    empty.textContent = 'Upload images to add them here.';
    items.push(empty);
  }
  $('thumbnails').replaceChildren(...items);
}

function toggleLibrary(open) {
  library.hidden = !open;
  $('library-button').setAttribute('aria-expanded', String(open));
  if (open) renderLibrary();
}

function clearDrop() {
  if (draggedBlock) {
    cursor = cursorBeforeDrag;
    draggedBlock = null;
    cursorBeforeDrag = null;
    doc.querySelector('.block-dragging')?.classList.remove('block-dragging');
    positionControls();
  }
  draggedAsset = null;
  doc.querySelector('.image-drop')?.classList.remove('image-drop');
}

function chooseImage(figure, after = false) {
  textTools?.select(null);
  imageMenuOpen = false;
  selectedImage = figure.dataset.image;
  cursor = null;
  const page = figure.closest('[data-page]').dataset.page;
  if (activePage !== page) {
    activePage = page;
    editingPage = null;
  }
  if (editingPage === page && figure.hasAttribute('data-column')) {
    const box = figure.getBoundingClientRect();
    cursor = after ? { column: Number(figure.dataset.column), after: figure.dataset.image }
      : cursorAt({ clientX: box.left + box.width / 2, clientY: box.top }, pageElement(page));
  }
  decorate();
  if (cursor) caretButton.focus({ preventScroll: true });
}

function imageGroup(section) {
  const group = section.querySelector(':scope > .extra-images');
  return group?.clientWidth ? group : section;
}

function cursorAt(event, section, moving) {
  const group = imageGroup(section);
  const box = group.getBoundingClientRect();
  const columns = pageColumns(section.dataset.page);
  const x = Math.max(0, Math.min(.999999, (event.clientX - box.left) / box.width));
  const column = Math.floor(x * columns);
  const figures = columnBlocks(group, column).filter(figure => figure.dataset.block !== moving);
  const index = figures.findIndex(figure => {
    const box = figure.getBoundingClientRect();
    return event.clientY < (moving ? box.top + box.height / 2 : box.bottom);
  });
  const slot = index === -1 ? figures.length : index;
  const prev = figures[slot - 1];
  const next = figures[slot];
  const start = prev ? imageEnd(prev) + rowGap(group, prev, next) : box.top;
  const y = Math.min(event.clientY, next?.getBoundingClientRect().top ?? Infinity);
  return {
    column,
    position: (column + .5) / columns,
    before: next?.dataset.row,
    next: next?.dataset.block,
    previous: prev?.dataset.block,
    space: Math.max(0, Math.round(y - start)),
  };
}

function columnBlocks(group, column) {
  return [...group.querySelectorAll(':scope > [data-column="' + column + '"]')];
}

function moveCursor(event) {
  if (event.target !== caretButton || !cursor || !editingPage || isMobile()) return false;
  const back = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
  const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
  if (!back && !forward) return false;
  event.preventDefault();

  const section = pageElement(editingPage);
  const column = columnBlocks(imageGroup(section), cursor.column);
  const id = cursor.after ?? cursor.next ?? cursor.previous;
  const index = column.findIndex(block => block.dataset.block === id);
  let block;
  let putAfter;
  if (cursor.edge) {
    block = column[index];
    putAfter = forward;
  } else if (cursor.after) {
    block = column[index + (forward ? 1 : 0)];
    putAfter = false;
  } else if (cursor.next) {
    block = column[index - (back ? 1 : 0)];
    putAfter = true;
  } else if (back) {
    block = column[index];
    putAfter = true;
  }
  if (block) {
    const box = block.getBoundingClientRect();
    cursor = putAfter ? { column: Number(block.dataset.column), after: block.dataset.block }
      : cursorAt({ clientX: box.left + box.width / 2, clientY: box.top }, section);
    keepCursorInView();
    positionControls();
  }
  return true;
}

function imageEnd(figure) {
  return figure.getBoundingClientRect().bottom + Number(figure.dataset.after || 0);
}

function spacingPoint(event, section) {
  const point = canvasPoint(event, section);
  const previous = blockElement(point.previous);
  const next = blockElement(point.next);
  const y = event.clientY;
  const box = next?.getBoundingClientRect();
  if (next?.hasAttribute('data-image') && y >= box.top && y < box.bottom &&
    (event.clientX < box.left || event.clientX >= box.right)) {
    return { column: point.column, after: point.next, edge: event.clientX < box.left ? 'left' : 'right' };
  }
  if (!previous) return point;
  const end = imageEnd(previous);
  if (!next || (y >= previous.getBoundingClientRect().bottom && y <= (end + next.getBoundingClientRect().top) / 2)) {
    return { column: point.column, after: point.previous };
  }
  return point;
}

function canvasPoint(event, section) {
  const copy = event.target.closest('.left-copy, .right-copy');
  if (!copy) return cursorAt(event, section);
  const columns = pageColumns(section.dataset.page);
  const bounds = imageGroup(section).getBoundingClientRect();
  const x = bounds.left + bounds.width * (copyColumn(copy, columns) + .5) / columns;
  return cursorAt({ clientX: x, clientY: event.clientY }, section);
}

function rowGap(group, above, below) {
  const gap = parseFloat(doc.defaultView.getComputedStyle(group).rowGap) || 0;
  return blockGap(gap, above?.hasAttribute('data-text'), below?.hasAttribute('data-text'));
}

function updateImageTools() {
  tools.replaceChildren();
  const element = imageElement(selectedImage);
  const settings = element ? ((home.imageActions ??= {})[selectedImage] ??= {}) : null;
  textTools?.selectMedia(settings);
  if (!element) return;
  const entry = findBlock(selectedImage);
  tools.append(button('Replace Image', replaceSelectedImage, 'editor-button'));
  for (const [key, title] of [['zoom', 'Enlarge on click'], ['linkEnabled', 'Enable link']]) {
    const label = doc.createElement('label');
    const checkbox = doc.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = Boolean(settings[key]);
    checkbox.addEventListener('change', () => {
      settings[key] = checkbox.checked;
      if (key === 'linkEnabled') textTools.selectMedia(settings);
      changed();
    });
    label.append(checkbox, title);
    tools.append(label);
  }
  if (!entry) return;

  const label = doc.createElement('label');
  const width = doc.createElement('input');
  width.type = 'number';
  width.min = 5;
  width.max = 100;
  width.step = 'any';
  width.value = Math.round(imageScale(entry.block) * 1000) / 10;
  label.append('Column width ', width, ' %');
  width.disabled = isMobile();
  width.addEventListener('change', () => {
    applyScale(entry.block, Number(width.value) / 100 || imageScale(entry.block));
    changed();
    redraw();
  });

  const sides = doc.createElement('label');
  const column = doc.createElement('select');
  const count = pageColumns(entry.page.id);
  for (let index = 0; index < count; index++) {
    const option = doc.createElement('option');
    option.value = index;
    option.textContent = String(index + 1);
    column.append(option);
  }
  column.value = element.dataset.column;
  column.disabled = isMobile() || count === 1;
  column.addEventListener('change', () => {
    entry.block.columnPosition = (Number(column.value) + .5) / count;
    changed();
    redraw();
  });
  sides.append('Column ', column);
  tools.append(label, sides);
}

function replaceSelectedImage() {
  replaceFromFile = selectedImage;
  files.click();
}

function applyScale(image, scale) {
  image.scale = Math.min(1, Math.max(.05, scale));
}

function isMobile() {
  return doc.defaultView.matchMedia('(max-width: 600px)').matches;
}

function preserveColumnCount(id) {
  const page = home.pages.find(item => item.id === id);
  if (page) page.columns ??= columnCount(page);
}

function insertRow(makeRow) {
  preserveColumnCount(editingPage);
  const rows = rowsFor(editingPage);
  const previousId = cursor.after ?? cursor.previous;
  const before = rows.findIndex(row => row.id === cursor.before);
  const previous = rows.findIndex(row => rowBlocks(row).some(block => block.id === previousId));
  const index = before >= 0 ? before : previous >= 0 ? previous + 1 : rows.length;
  const position = cursor.position ?? (cursor.column + .5) / pageColumns(editingPage);
  const space = cursor.space ?? 0;
  const row = { id: crypto.randomUUID(), space };
  rows.splice(index, 0, Object.assign(row, makeRow(position)));
}

function addText() {
  if (!editingPage || !cursor || isMobile()) return;
  const id = crypto.randomUUID();
  insertRow(columnPosition => ({
    text: { id, kind: 'text', columnPosition, text: 'Type your text here.' },
  }));
  selectedImage = null;
  imageMenuOpen = false;
  cursor = null;
  changed();
  redraw();
  const text = blockElement(id).querySelector('.column-text-body');
  text.focus();
  const range = doc.createRange();
  range.selectNodeContents(text);
  const selection = doc.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function insertImage(fields) {
  const id = crypto.randomUUID();
  const single = pageColumns(editingPage) === 1;
  insertRow(columnPosition => ({
    images: [{ id, ...fields, columnPosition, scale: single ? 1 : .5 }],
  }));
  return id;
}

function addImage() {
  if (!editingPage || isMobile()) return;
  if (!cursor) {
    const column = selectedColumn ?? 0;
    const last = columnBlocks(imageGroup(pageElement(editingPage)), column).at(-1);
    cursor = { column, after: last?.dataset.block };
  }
  selectedImage = insertImage({ src: '', ratio: '3 / 4', alt: 'Image' });
  imageMenuOpen = false;
  cursor = null;
  pickedAsset = null;
  toggleLibrary(false);
  changed();
  redraw();
  imageElement(selectedImage)?.focus({ preventScroll: true });
}

function deleteImage() {
  const id = selectedImage;
  const figure = imageElement(id);
  if (!figure || isMobile()) return;
  const entry = findBlock(id);
  if (entry) {
    preserveColumnCount(entry.page.id);
    programmes.forEach((programme, index) => {
      if (programme.image !== id) return;
      const key = 'programme-image-' + index;
      if (!Object.hasOwn(home.replacements, key)) home.replacements[key] = { ...entry.block };
    });
    indexRows.forEach((row, index) => row.forEach((image, column) => {
      if (image !== id) return;
      const key = 'index-image-' + index + '-' + column;
      if (!Object.hasOwn(home.replacements, key)) home.replacements[key] = { ...entry.block, ratio: '3 / 1' };
    }));
    entry.row.images.splice(entry.row.images.indexOf(entry.block), 1);
    if (!entry.row.images.length) entry.rows.splice(entry.rows.indexOf(entry.row), 1);
  } else {
    home.replacements[id] = null;
  }
  if (home.imageActions) delete home.imageActions[id];
  selectedImage = null;
  imageMenuOpen = false;
  cursor = null;
  changed();
  redraw();
}

function place(assetId, section, figure) {
  imageMenuOpen = false;
  const asset = home.assets[assetId];
  if (!asset) return;
  const fields = { asset: assetId, src: '', ratio: asset.ratio, alt: asset.alt };
  if (figure) {
    const id = figure.dataset.image;
    const entry = findBlock(id);
    if (entry) Object.assign(entry.block, fields);
    else home.replacements[id] = fields;
    selectedImage = id;
    activePage = section.dataset.page;
    if (editingPage !== activePage) editingPage = null;
    cursor = null;
  } else {
    if (section.dataset.page !== editingPage || !cursor) return;
    selectedImage = insertImage(fields);
    cursor = null;
  }
  pickedAsset = null;
  renderLibrary();
  changed();
  redraw();
  imageElement(selectedImage)?.focus({ preventScroll: true });
}

function positionControls() {
  updateAddTextButton();
  const view = doc.defaultView;
  const figure = imageElement(selectedImage);
  const box = figure?.getBoundingClientRect();
  const visible = !draggedBlock && !!box && box.bottom > 0 && box.top < view.innerHeight && !isMobile();
  imageMenu.hidden = !visible || box.top + 36 < 0;
  replaceButton.hidden = !visible || box.width < 62 || box.height < 62 ||
    box.top + box.height / 2 < 24 || box.top + box.height / 2 > view.innerHeight - 24;
  resizeHandle.hidden = !visible || !figure?.hasAttribute('data-column') || box.bottom > view.innerHeight + 2;
  tools.hidden = !visible || !imageMenuOpen;
  imageMenu.setAttribute('aria-expanded', String(!tools.hidden));
  if (visible) {
    imageMenu.style.left = Math.max(4, box.left + 9) + 'px';
    imageMenu.style.top = Math.max(4, box.top + 9) + 'px';
    replaceButton.style.left = box.left + box.width / 2 + 'px';
    replaceButton.style.top = box.top + box.height / 2 + 'px';
    const right = box.right + 10;
    const x = right + tools.offsetWidth + 8 <= view.innerWidth ? right : Math.max(8, box.left - tools.offsetWidth - 10);
    tools.style.left = x + 'px';
    tools.style.top = Math.max(8, Math.min(box.top, view.innerHeight - tools.offsetHeight - 8)) + 'px';
    resizeHandle.style.left = Math.max(0, Math.min(view.innerWidth - 26, box.right - 29)) + 'px';
    resizeHandle.style.top = box.bottom - 29 + 'px';
  }
  caretButton.hidden = !cursor || !editingPage || isMobile();
  if (!caretButton.hidden) {
    const section = pageElement(editingPage);
    const group = imageGroup(section);
    const pageBox = group.getBoundingClientRect();
    const y = cursorY(group);
    const count = pageColumns(editingPage);
    const alignment = columnAlignment(cursor.column, count, home.alignments?.[editingPage]?.[count]);
    const width = pageBox.width / count;
    const point = { left: 5, center: width / 2, right: width - 5 }[alignment];
    const sideBox = cursor.edge ? blockElement(cursor.after)?.getBoundingClientRect() : null;
    if (sideBox) {
      const top = Math.max(0, sideBox.top);
      const bottom = Math.min(view.innerHeight, sideBox.bottom);
      const edge = cursor.edge === 'left' ? sideBox.left - 4 : sideBox.right + 4;
      caretButton.dataset.position = 'alongside';
      caretButton.style.left = Math.max(3, Math.min(view.innerWidth - 3, edge)) + 'px';
      caretButton.style.top = top + 'px';
      caretButton.style.height = Math.max(0, bottom - top) + 'px';
      caretButton.style.opacity = bottom > top ? '1' : '0';
    } else {
      caretButton.dataset.position = cursor.after ? 'after' : 'before';
      caretButton.style.left = pageBox.left + cursor.column * width + point + 'px';
      caretButton.style.top = Math.min(view.innerHeight - 11, Math.max(11, y)) + 'px';
      caretButton.style.height = '';
      caretButton.style.opacity = y < 0 || y > view.innerHeight ? '0' : '1';
    }
  }
}

function cursorY(group) {
  const after = blockElement(cursor.after);
  if (after) return imageEnd(after) + 7;
  const previous = blockElement(cursor.previous);
  return (previous ? imageEnd(previous) + rowGap(group, previous, blockElement(cursor.next))
    : group.getBoundingClientRect().top) + cursor.space;
}

function keepCursorInView() {
  const group = imageGroup(pageElement(editingPage));
  const view = doc.defaultView;
  const y = cursorY(group);
  const minimum = (doc.querySelector('.site-header:not([hidden])')?.getBoundingClientRect().bottom ?? 0) + 12;
  const maximum = view.innerHeight - 42;
  if (y > maximum) view.scrollBy(0, y - maximum);
  else if (y < minimum) view.scrollBy(0, y - minimum);
}

function resizeImage(event) {
  if (event.button !== 0) return;
  const figure = imageElement(selectedImage);
  const entry = findBlock(selectedImage);
  if (!figure || !entry) return;
  event.preventDefault();
  resizeHandle.setPointerCapture(event.pointerId);
  const base = figure.parentElement.getBoundingClientRect().width / pageColumns(entry.page.id);
  const start = event.clientX;
  const startY = event.clientY;
  const initial = imageScale(entry.block);
  const room = doc.documentElement.clientWidth - start;
  const [ratioWidth, ratioHeight = 1] = entry.block.ratio.split('/').map(Number);
  const originalScale = entry.block.scale;
  const move = pointer => {
    const horizontal = pointer.clientX - start;
    const down = pointer.clientY - startY;
    const travel = room < base * (1 - initial) && down > 0
      ? Math.max(horizontal, down * ratioWidth / ratioHeight) : horizontal;
    applyScale(entry.block, initial + travel / base);
    renderHome.layout();
    tools.querySelector('input').value = Math.round(imageScale(entry.block) * 1000) / 10;
    positionControls();
  };
  const end = pointer => {
    resizeHandle.removeEventListener('pointermove', move);
    resizeHandle.removeEventListener('pointerup', end);
    resizeHandle.removeEventListener('pointercancel', end);
    if (pointer.type === 'pointerup' && imageScale(entry.block) !== initial) changed();
    else entry.block.scale = originalScale;
    redraw();
  };
  resizeHandle.addEventListener('pointermove', move);
  resizeHandle.addEventListener('pointerup', end);
  resizeHandle.addEventListener('pointercancel', end);
}

function adjustSpacing(event) {
  if (isMobile() || (event.key !== 'Enter' && event.key !== 'Backspace')) return;
  const figure = event.target.closest('[data-image]');
  const entry = figure && findBlock(figure.dataset.image);
  if (event.target !== caretButton && entry?.page.id !== editingPage) return;
  if (!editingPage || (!entry && !cursor)) return;
  event.preventDefault();
  const delta = event.key === 'Enter' ? 22 : -22;
  const after = cursor?.after && findBlock(cursor.after);
  const next = entry ?? (cursor?.next && findBlock(cursor.next));
  const target = after || next;
  if (target) {
    const key = after ? 'afterSpace' : 'space';
    const current = target.block[key] ?? (after ? 0 : target.row.space);
    const updated = Math.max(0, current + delta);
    if (updated !== current) {
      target.block[key] = updated;
      if (!after && cursor?.next === target.block.id) {
        cursor.space = Math.max(0, cursor.space + updated - current);
      }
      changed();
      renderHome.layout();
    }
  } else {
    cursor.space = Math.max(0, cursor.space + delta);
  }
  if (cursor) {
    if (event.key === 'Enter') delete cursor.edge;
    const group = imageGroup(pageElement(editingPage));
    const tail = cursor.next || cursor.after ? 0 : Math.max(0, cursorY(group) - group.getBoundingClientRect().top + 32);
    group.style.setProperty('--cursor-depth', tail + 'px');
    keepCursorInView();
  }
  positionControls();
}

function activateText(text, event) {
  activePage = text.closest('[data-page]').dataset.page;
  editingPage = activePage;
  selectedImage = null;
  imageMenuOpen = false;
  cursor = null;
  decorate();
  text.focus({ preventScroll: true });
  const caret = doc.caretPositionFromPoint?.(event.clientX, event.clientY);
  const selection = doc.getSelection();
  if (caret && text.contains(caret.offsetNode)) {
    selection.collapse(caret.offsetNode, caret.offset);
  } else {
    selection.selectAllChildren(text);
    selection.collapseToEnd();
  }
}

function handleCanvasClick(event) {
  togglePages(false);
  toggleAlignments(false);
  if (event.target.closest('.page-controls, .editor-button, .image-tools, .insertion-cursor')) return;
  const text = event.target.closest('.styled-text');
  if (text?.closest('[data-page]') && !isMobile()) {
    if (event.target.closest('a')) event.preventDefault();
    if (!text.isContentEditable) activateText(text, event);
    textTools.select(text);
    selectedText(text);
    return;
  }
  const section = event.target.closest('[data-page]');
  if (!section) return;
  if (isMobile()) {
    showStatus('Switch to Desktop to edit the layout.');
    return;
  }
  const figure = event.target.closest('[data-image]');
  if (pickedAsset && (figure || editingPage === section.dataset.page)) {
    if (!figure) cursor = canvasPoint(event, section);
    place(pickedAsset, section, figure);
  } else if (figure) {
    const box = figure.getBoundingClientRect();
    chooseImage(figure, event.clientY >= box.bottom - Math.min(24, box.height / 4));
  } else {
    choosePage(section.dataset.page);
    const point = spacingPoint(event, section);
    selectedColumn = point.column;
    if (editingPage === section.dataset.page) {
      cursor = point;
      positionControls();
      caretButton.focus({ preventScroll: true });
    }
    toggleAlignments(false);
  }
}

function startBlockDrag(event) {
  const source = event.target.closest('.text-move, [data-image][draggable="true"]');
  const block = source?.closest('[data-block]');
  if (!block || block.closest('[data-page]').dataset.page !== editingPage) return;
  draggedBlock = block.dataset.block;
  cursorBeforeDrag = cursor;
  block.classList.add('block-dragging');
  event.dataTransfer.setData(blockDragType, draggedBlock);
  event.dataTransfer.effectAllowed = 'move';
  positionControls();
}

function moveBlock(id, point) {
  const entry = findBlock(id);
  if (!entry || entry.page.id !== editingPage) return;
  const block = entry.block;
  preserveColumnCount(editingPage);
  if (block.kind === 'text') {
    entry.rows.splice(entry.rows.indexOf(entry.row), 1);
  } else {
    entry.row.images.splice(entry.row.images.indexOf(block), 1);
    if (!entry.row.images.length) entry.rows.splice(entry.rows.indexOf(entry.row), 1);
  }
  cursor = point;
  insertRow(columnPosition => {
    block.columnPosition = columnPosition;
    delete block.space;
    return block.kind === 'text' ? { text: block } : { images: [block] };
  });
  selectedImage = block.kind === 'text' ? null : id;
  selectedColumn = point.column;
  imageMenuOpen = false;
  cursor = null;
  changed();
  redraw();
  if (selectedImage) imageElement(id)?.focus({ preventScroll: true });
}

function removeEmptyText(element) {
  if (!element?.isConnected || element.textContent.replace(/\u200b/g, '').trim()) return;
  const record = textRecord(element);
  if (!record) return;
  if (element.dataset.copy) {
    record.html = '';
    element.hidden = true;
  } else {
    const wrapper = element.closest('[data-text]');
    const entry = findBlock(wrapper.dataset.text);
    if (!entry) return;
    const parent = wrapper.parentElement;
    entry.rows.splice(entry.rows.indexOf(entry.row), 1);
    wrapper.remove();
    parent.toggleAttribute('data-text-only', entry.rows.length > 0 && entry.rows.every(row => row.text));
  }
  textTools.select(null);
  changed();
  renderHome.layout();
}

function bindCanvas() {
  doc.addEventListener('dragstart', startBlockDrag);
  doc.addEventListener('dragend', clearDrop);
  doc.addEventListener('click', handleCanvasClick);
  doc.addEventListener('input', event => {
    const text = event.target.closest('.styled-text[contenteditable]');
    const record = textRecord(text);
    if (!record) return;
    record.html = editableMarkup(text);
    changed();
    renderHome.layout();
  });
  doc.addEventListener('focusout', event => {
    const text = event.target.closest('.styled-text[contenteditable]');
    if (text) removeEmptyText(text);
  });
  doc.addEventListener('paste', event => {
    if (!event.target.closest('.styled-text[contenteditable]')) return;
    event.preventDefault();
    doc.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
  });
  doc.addEventListener('beforeinput', event => {
    if (event.inputType === 'insertFromDrop' && event.target.closest('.styled-text[contenteditable]')) {
      event.preventDefault();
    }
  });
  doc.addEventListener('keydown', event => {
    if (event.target.closest('input, select, textarea, [contenteditable]') || moveCursor(event)) return;
    if (event.key === 'Delete' && selectedImage && !isMobile()) {
      event.preventDefault();
      deleteImage();
    } else if (event.key === 'Escape') {
      selectedImage = null;
      imageMenuOpen = false;
      cursor = null;
      pickedAsset = null;
      toggleAlignments(false);
      toggleLibrary(false);
      decorate();
      renderLibrary();
    } else if (event.key === 'Enter' && event.target.matches('[data-image]') &&
      event.target.closest('[data-page]').dataset.page !== editingPage) {
      chooseImage(event.target);
    } else {
      adjustSpacing(event);
    }
  });
  doc.addEventListener('dragover', event => {
    if (isMobile()) return;
    const section = event.target.closest('[data-page]');
    if (draggedBlock) {
      if (section?.dataset.page !== editingPage) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      cursor = cursorAt(event, section, draggedBlock);
      positionControls();
      return;
    }
    if (!draggedAsset && !event.dataTransfer.types.includes('application/x-aedl-image')) return;
    const figure = event.target.closest('[data-image]');
    if (!figure && (!editingPage || section?.dataset.page !== editingPage)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    doc.querySelector('.image-drop')?.classList.remove('image-drop');
    if (figure) {
      figure.classList.add('image-drop');
    } else {
      cursor = cursorAt(event, section);
      positionControls();
    }
  });
  doc.addEventListener('drop', event => {
    if (isMobile()) return;
    if (draggedBlock && event.dataTransfer.getData(blockDragType) === draggedBlock) {
      const section = event.target.closest('[data-page]');
      if (section?.dataset.page === editingPage) {
        event.preventDefault();
        const point = cursorAt(event, section, draggedBlock);
        const id = draggedBlock;
        clearDrop();
        moveBlock(id, point);
      }
      return;
    }
    const assetId = event.dataTransfer.getData('application/x-aedl-image') || draggedAsset;
    clearDrop();
    if (!home.assets[assetId]) return;
    event.preventDefault();
    const section = event.target.closest('[data-page]');
    const figure = event.target.closest('[data-image]');
    if (!section || (!figure && section.dataset.page !== editingPage)) return;
    if (!figure) cursor = cursorAt(event, section);
    place(assetId, section, figure);
  });
  doc.defaultView.addEventListener('scroll', positionControls, { passive: true });
  doc.defaultView.addEventListener('resize', () => { renderHome.layout(); decorate(); });
}

function setMode(mobile) {
  textTools?.select(null);
  $('canvas').classList.toggle('mobile', mobile);
  $('booking-settings').classList.toggle('mobile', mobile);
  $('mobile').setAttribute('aria-pressed', String(mobile));
  $('desktop').setAttribute('aria-pressed', String(!mobile));
  if (!bookingOpen) {
    renderHome.layout();
    decorate();
  }
}

function openBookingSettings(open) {
  bookingOpen = open;
  $('booking-settings').hidden = !open;
  $('canvas').hidden = open;
  $('booking-settings-button').setAttribute('aria-pressed', String(open));
  if (open) {
    togglePages(false);
    toggleAlignments(false);
    textTools.select(null);
    toggleLibrary(false);
  } else {
    renderHome.layout();
    decorate();
  }
  updateSaveButton();
}

async function save() {
  if (bookingOpen) {
    if (saving || !bookingSettings.dirty) return;
    saving = true;
    updateSaveButton();
    try {
      await bookingSettings.save();
      showStatus('예약 일정을 저장했습니다.');
    } catch (error) {
      showStatus(error.message || '예약 일정을 저장하지 못했습니다.', true);
    } finally {
      saving = false;
      updateSaveButton();
    }
    return;
  }
  if (saving || converting || !dirty) return;
  for (const text of doc.querySelectorAll('.styled-text[contenteditable]:not([hidden])')) removeEmptyText(text);
  saving = true;
  updateSaveButton();
  const draft = structuredClone(home);
  dirty = false;
  try {
    home.revision = await saveHome(draft);
    showStatus('Published to AEDL.');
  } catch (error) {
    dirty = true;
    showStatus(error.message || 'Could not save the changes.', true);
  } finally {
    saving = false;
    updateSaveButton();
  }
}

async function uploadFiles() {
  if (converting) return;
  const target = replaceFromFile;
  replaceFromFile = null;
  const uploads = [...files.files];
  files.value = '';
  if (!uploads.length) return;
  converting = true;
  $('upload').disabled = true;
  updateSaveButton();
  const failed = [];
  let firstId;
  for (let index = 0; index < uploads.length; index++) {
    const file = uploads[index];
    showStatus('Optimizing image ' + (index + 1) + ' of ' + uploads.length + '…', true);
    try {
      const asset = await optimizeImage(file, cloudImageLimit);
      const id = crypto.randomUUID();
      showStatus('Uploading image ' + (index + 1) + ' of ' + uploads.length + '…', true);
      home.assets[id] = await saveImageAsset(id, asset);
      firstId ??= id;
      changed();
    } catch (error) {
      failed.push(file.name + ' — ' + error.message);
    }
  }
  if (target && firstId) {
    const figure = imageElement(target);
    if (figure) place(firstId, figure.closest('[data-page]'), figure);
  }
  converting = false;
  $('upload').disabled = false;
  updateSaveButton();
  toggleLibrary(true);
  showStatus(failed.length ? 'Upload failed. ' + failed.join(' / ') : 'Images ready to place.', failed.length > 0);
}

async function initialize() {
  home = await loadHome({ admin: true }) ?? defaultHome();
  await initializeSchedule();
  const ready = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
  frame.title = 'AEDL homepage preview';
  frame.src = new URL('../?editor=4', import.meta.url);
  $('canvas').append(frame);
  await ready;
  doc = frame.contentDocument;
  if (!doc?.querySelector('#work')) throw new Error('The AEDL preview could not be opened.');
  const stylesheet = doc.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./canvas.css?v=10', import.meta.url);
  doc.head.append(stylesheet);
  tools = doc.createElement('div');
  tools.className = 'image-tools';
  tools.id = 'image-settings';
  tools.setAttribute('aria-label', 'Image settings');
  imageMenu = button('···', () => {
    imageMenuOpen = !imageMenuOpen;
    positionControls();
    if (imageMenuOpen) tools.querySelector('button')?.focus({ preventScroll: true });
    else if (cursor) caretButton.focus({ preventScroll: true });
  }, 'editor-button image-menu');
  imageMenu.setAttribute('aria-controls', tools.id);
  imageMenu.setAttribute('aria-label', 'Image settings');
  replaceButton = button('', replaceSelectedImage, 'editor-button image-replace');
  replaceButton.setAttribute('aria-label', 'Replace image');
  const icon = doc.createElement('span');
  icon.className = 'image-icon';
  icon.setAttribute('aria-hidden', 'true');
  replaceButton.append(icon);
  resizeHandle = button('⤡', () => {}, 'editor-button resize-image');
  resizeHandle.setAttribute('aria-label', 'Drag to resize. You can also enter Width.');
  resizeHandle.addEventListener('pointerdown', resizeImage);
  caretButton = button('', () => {}, 'insertion-cursor');
  caretButton.setAttribute('aria-label', 'Image insertion point. Arrow keys move before or after a block. Enter adds a line. Backspace removes a line.');
  doc.body.append(imageMenu, replaceButton, tools, resizeHandle, caretButton);
  renderHome = createHomeRenderer(doc, { editor: true });
  bindCanvas();
  textTools = bindTextTools({
    doc,
    getRecord: textRecord,
    getPages: () => [{ id: 'home', title: 'Home' },
      ...orderedPages(home).filter(page => page.id !== home.menuPage),
      { id: 'booking', title: 'Booking' }],
    changed: () => { changed(); renderHome.layout(); },
    onSelect: selectedText,
    onOpen: () => { toggleAlignments(false); togglePages(false); },
  });
  redraw();

  bookingSettings = mountBookingSettings($('booking-settings'), updateSaveButton);
  $('booking-settings-button').addEventListener('click', () => openBookingSettings(!bookingOpen));
  $('pages-button').addEventListener('click', () => {
    if (bookingOpen) openBookingSettings(false);
    togglePages(pageList.hidden);
  });
  $('align-button').addEventListener('click', () => toggleAlignments(alignmentMenu.hidden));
  alignmentMenu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      toggleAlignments(false);
      $('align-button').focus();
    }
  });
  $('add-text').addEventListener('click', addText);
  $('add-image').addEventListener('click', addImage);
  $('add').addEventListener('click', () => {
    if (isMobile()) setMode(false);
    let number = home.pages.length + 1;
    while (home.pages.some(page => page.title === 'Page ' + number)) number++;
    const page = { id: crypto.randomUUID(), title: 'Page ' + number, columns: 2, flushColumns: true, rows: [] };
    home.pages.push(page);
    activePage = page.id;
    editingPage = page.id;
    selectedColumn = null;
    selectedImage = null;
    cursor = null;
    togglePages(false);
    toggleAlignments(false);
    changed();
    redraw();
    pageElement(page.id).scrollIntoView({ block: 'start' });
  });
  $('upload').addEventListener('click', () => {
    replaceFromFile = null;
    toggleLibrary(true);
    files.click();
  });
  $('library-button').addEventListener('click', () => {
    if (bookingOpen) openBookingSettings(false);
    toggleLibrary(library.hidden);
  });
  $('close-library').addEventListener('click', () => toggleLibrary(false));
  $('desktop').addEventListener('click', () => setMode(false));
  $('mobile').addEventListener('click', () => setMode(true));
  $('save').addEventListener('click', save);
  files.addEventListener('change', uploadFiles);
  window.addEventListener('beforeunload', event => {
    if (dirty || bookingSettings?.dirty || saving || converting) event.preventDefault();
  });

  $('toolbar').hidden = false;
  $('canvas').hidden = false;
  $('status').hidden = true;
}

async function startEditor() {
  $('logout').addEventListener('click', async () => {
    if (dirty || bookingSettings?.dirty || saving || converting) {
      if (!window.confirm('저장하지 않은 변경 사항이 있습니다. 로그아웃하시겠습니까?')) return;
    }
    await signOutEditor();
    location.reload();
  });
  if (!(await getEditorUser())) {
    const form = $('admin-login');
    form.hidden = false;
    $('status').hidden = true;
    form.elements.username.focus();
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const submit = form.querySelector('button');
      submit.disabled = true;
      form.querySelector('[role="alert"]').textContent = '';
      try {
        await signInEditor(form.elements.username.value.trim(), form.elements.password.value);
        form.reset();
        form.hidden = true;
        showStatus('Loading AEDL…', true);
        await initialize();
      } catch (error) {
        if (form.hidden) showStatus(error.message, true);
        else form.querySelector('[role="alert"]').textContent = '로그인하지 못했습니다. 이메일, 비밀번호와 Firebase 인증 설정을 확인해 주세요.';
      } finally {
        submit.disabled = false;
      }
    });
    return;
  }
  await initialize();
}

startEditor().catch(error => showStatus(error.message || 'Could not open the editor.', true));

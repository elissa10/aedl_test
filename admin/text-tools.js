import { applyTextStyle, editableMarkup, safeTextLink, textStyles } from '../rich-text.js';

const commands = [
  ['bold', 'B', 'Bold'], ['italic', 'I', 'Italic'], ['superscript', 'A²', 'Superscript'],
  ['subscript', 'A₂', 'Subscript'], ['underline', 'U', 'Underline'], ['strikeThrough', 'S', 'Strikethrough'],
];

export function bindTextTools({ doc, getRecord, getPages, changed, onSelect, onOpen }) {
  const outer = document;
  const $ = id => outer.getElementById(id);
  const toolbarButtons = [...outer.querySelectorAll('[data-text-panel]')];
  const styles = $('text-styles');
  const details = $('text-details');
  const links = $('text-links');
  const feedback = $('link-feedback');
  let active, selection, open, media;

  function toggle(panel, button) {
    if (open) open.hidden = true;
    open = panel;
    for (const item of toolbarButtons) item.setAttribute('aria-expanded', String(item === button));
    if (!panel) return;
    onOpen();
    panel.hidden = false;
    panel.style.left = Math.max(0, Math.min(button.offsetLeft, outer.body.clientWidth - panel.offsetWidth)) + 'px';
  }

  function remember() {
    const current = doc.getSelection();
    if (active && current.rangeCount && active.contains(current.anchorNode) && active.contains(current.focusNode)) {
      selection = current.getRangeAt(0).cloneRange();
    }
  }

  function sync() {
    const record = getRecord(active);
    if (!record) return;
    const preset = record.format?.preset ?? 'bodycopy';
    for (const item of styles.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item.value === preset));
    $('text-scale').value = record.format?.scale ?? 100;
    $('text-leading').value = record.format?.lineHeight ?? '';
    $('text-leading').placeholder = Number.parseFloat((doc.defaultView.getComputedStyle(active).lineHeight || '0')) /
      Number.parseFloat(doc.defaultView.getComputedStyle(active).fontSize) || 'Auto';
  }

  function select(element) {
    if (active !== element) {
      active = element;
      selection = null;
    }
    media = null;
    remember();
    refreshButtons();
    if (!active) toggle();
  }

  function refreshButtons() {
    for (const control of toolbarButtons) {
      const link = control.dataset.textPanel === 'text-links';
      control.disabled = !active?.isContentEditable && !(link && media);
      control.title = control.disabled ? (link ? 'Select text or a link-enabled image' : 'Select a text box') : '';
    }
  }

  function selectMedia(settings) {
    if (!settings?.linkEnabled) {
      if (media) toggle();
      media = null;
    } else {
      active = null;
      selection = null;
      media = settings;
    }
    refreshButtons();
  }

  function updateFormat(property, value) {
    if (!active?.isConnected) return;
    const record = getRecord(active);
    record.format ??= {};
    record.format[property] = value;
    applyTextStyle(active, record.format);
    changed();
    sync();
  }

  function restoreSelection(wholeBox = false) {
    if (!active?.isConnected || !active.isContentEditable) return false;
    const range = selection?.cloneRange() ?? doc.createRange();
    if (!selection || (range.collapsed && wholeBox)) {
      range.selectNodeContents(active);
      if (!wholeBox) range.collapse(false);
    }
    active.focus({ preventScroll: true });
    const current = doc.getSelection();
    current.removeAllRanges();
    current.addRange(range);
    return true;
  }

  function edit(command, value) {
    if (!restoreSelection(true)) return false;
    const success = doc.execCommand(command, false, value);
    if (success) {
      getRecord(active).html = editableMarkup(active);
      changed();
      remember();
    }
    for (const button of details.querySelectorAll('[data-command]')) {
      button.setAttribute('aria-pressed', String(doc.queryCommandState(button.dataset.command)));
    }
    return success;
  }

  for (const [value, name] of textStyles) {
    const option = outer.createElement('button');
    option.type = 'button';
    option.value = value;
    option.textContent = name;
    option.addEventListener('click', () => {
      updateFormat('preset', value);
      toggle();
      restoreSelection();
    });
    styles.append(option);
  }
  for (const [command, label, title] of commands) {
    const control = outer.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.title = title;
    control.setAttribute('aria-label', title);
    control.setAttribute('aria-pressed', 'false');
    control.dataset.command = command;
    control.addEventListener('click', () => edit(command));
    $('format-marks').append(control);
  }

  for (const control of toolbarButtons) {
    control.addEventListener('pointerdown', event => {
      remember();
      event.preventDefault();
    });
    control.addEventListener('click', () => {
      if (!active?.isConnected && !media) return;
      const panel = $(control.dataset.textPanel);
      if (panel === open) return toggle();
      sync();
      if (panel === links) {
        const target = $('page-link-target');
        target.replaceChildren(new Option('Choose a page…', ''));
        for (const page of getPages()) target.add(new Option(page.title, '#' + page.id));
        target.value = media?.href?.startsWith('#') ? media.href : '';
        $('external-url').value = media?.href && !media.href.startsWith('#') ? media.href : '';
        feedback.textContent = '';
      }
      toggle(panel, control);
    });
  }

  $('text-color').addEventListener('change', event => edit('foreColor', event.target.value));
  for (const [id, key] of [['text-scale', 'scale'], ['text-leading', 'lineHeight']]) {
    $(id).addEventListener('change', event => {
      const input = event.target;
      if (input.validity.valid) updateFormat(key, input.value === '' ? undefined : input.valueAsNumber);
      else input.reportValidity();
    });
  }
  function link(value, external) {
    const href = safeTextLink(value.trim());
    if (!href || (external ? href.startsWith('#') : !href.startsWith('#'))) {
      feedback.textContent = external ? 'Enter a full http:// or https:// URL.' : 'Choose a page to link to.';
      return;
    }
    if (media) {
      media.href = href;
      changed();
      toggle();
    } else if (edit('createLink', href)) toggle();
  }
  $('apply-page-link').addEventListener('click', () => link($('page-link-target').value, false));
  $('external-link-form').addEventListener('submit', event => {
    event.preventDefault();
    link($('external-url').value, true);
  });
  $('remove-text-link').addEventListener('click', () => {
    if (media) {
      delete media.href;
      changed();
      toggle();
    } else if (edit('unlink')) toggle();
  });
  outer.addEventListener('pointerdown', event => {
    if (open && !open.contains(event.target) && !event.target.closest('[data-text-panel]')) toggle();
  });
  doc.addEventListener('pointerdown', () => toggle());
  outer.addEventListener('keydown', event => {
    if (event.key === 'Escape' && open) toggle();
  });
  function activateCurrentText(element) {
    const text = element?.closest('.styled-text[contenteditable="true"]');
    if (!text || text === active) return;
    select(text);
    onSelect(text);
  }

  doc.addEventListener('selectionchange', () => {
    activateCurrentText(doc.activeElement);
    remember();
  });
  doc.addEventListener('focusin', event => activateCurrentText(event.target));
  return { select, selectMedia, close: () => toggle() };
}

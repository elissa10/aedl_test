export const textStyles = [
  ['bodycopy', 'Bodycopy'], ['head', 'Head'], ['subhead', 'Subhead'], ['caption', 'Caption'],
];

const safeTags = new Set(['A', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'SUP', 'SUB', 'SPAN', 'BR', 'DIV', 'P', 'FONT']);
const discardTags = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'TEMPLATE', 'SVG', 'MATH']);
const allowedStyles = {
  color: /^(#[\da-f]{3,8}|rgba?\([\d., /%]+\))$/i,
  fontWeight: /^(normal|bold|[1-9]00)$/,
  fontStyle: /^(normal|italic)$/,
  textDecorationLine: /^(none|underline|line-through|underline line-through|line-through underline)$/,
  verticalAlign: /^(baseline|super|sub)$/,
};

export function safeTextLink(value) {
  if (/^#[a-z\d_-]+$/i.test(value)) return value;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function cleanNodes(source, destination) {
  const doc = destination.ownerDocument;
  for (const node of source.childNodes) {
    if (node.nodeType === 3) {
      destination.append(doc.createTextNode(node.data));
      continue;
    }
    if (node.nodeType !== 1 || discardTags.has(node.tagName)) continue;
    if (!safeTags.has(node.tagName)) {
      cleanNodes(node, destination);
      continue;
    }
    const tag = node.tagName === 'FONT' ? 'span' : node.tagName.toLowerCase();
    const link = tag === 'a' ? safeTextLink(node.getAttribute('href') ?? '') : null;
    if (tag === 'a' && !link) {
      cleanNodes(node, destination);
      continue;
    }
    const element = doc.createElement(tag);
    if (link) {
      element.setAttribute('href', link);
      if (!link.startsWith('#')) {
        element.target = '_blank';
        element.rel = 'noopener noreferrer';
      }
    }
    for (const [property, pattern] of Object.entries(allowedStyles)) {
      const value = property === 'color' && node.tagName === 'FONT'
        ? node.getAttribute('color') : node.style?.[property];
      if (value && pattern.test(value)) element.style[property] = value;
    }
    cleanNodes(node, element);
    destination.append(element);
  }
}

export function editableMarkup(element) {
  const output = element.ownerDocument.createElement('div');
  cleanNodes(element, output);
  return output.innerHTML;
}

export function applyTextStyle(element, format = {}) {
  const preset = textStyles.some(([value]) => value === format.preset) ? format.preset : 'bodycopy';
  element.dataset.textStyle = preset;
  element.style.setProperty('--text-scale', String(Math.min(300, Math.max(25, Number(format.scale) || 100)) / 100));
  if (format.lineHeight != null) {
    element.style.setProperty('--text-leading', String(Math.min(4, Math.max(.7, Number(format.lineHeight) || 1.45))));
  } else {
    element.style.removeProperty('--text-leading');
  }
}

export function renderStyledText(element, record, fallback = '') {
  element.classList.add('styled-text');
  applyTextStyle(element, record?.format);
  if (typeof record?.html === 'string') {
    const template = element.ownerDocument.createElement('template');
    template.innerHTML = record.html;
    element.replaceChildren();
    cleanNodes(template.content, element);
  } else {
    element.textContent = record?.text ?? fallback;
  }
}

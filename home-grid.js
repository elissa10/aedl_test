export function rowBlocks(row) {
  return row.text ? [row.text] : row.images;
}

export function columnCount(page) {
  if (page.columns) return page.columns;
  const photos = page.rows.flatMap(rowBlocks);
  return photos.length && photos.every(photo => photo.side === 'spread') ? 1 : 2;
}

const mobileColumnCounts = [1, 2, 3, 4, 3, 2, 3, 4];

export function responsiveColumnCount(desktop, mobile) {
  return mobile ? mobileColumnCounts[desktop - 1] : desktop;
}

export function imageScale(image) {
  return image.kind === 'text' ? 1 : image.scale ?? image.width / 100;
}

export function imageColumn(image, columns) {
  const position = image.columnPosition ?? { left: .25, right: .75, spread: .5 }[image.side];
  return Math.min(columns - 1, Math.floor(position * columns));
}

export function columnAlignment(column, columns, settings) {
  const custom = settings?.[column];
  if (custom === 'left' || custom === 'center' || custom === 'right') return custom;
  const midpoint = (column + .5) / columns;
  return midpoint === .5 ? 'center' : midpoint < .5 ? 'right' : 'left';
}

function alignedLeft(start, end, width, alignment) {
  const free = end - start - width;
  return start + free * { left: 0, center: .5, right: 1 }[alignment];
}

export function gridPlacement(image, columns, mobile, inset = {}, alignments) {
  const column = imageColumn(image, columns);
  const mobileText = mobile && image.kind === 'text';
  const displayedColumns = mobileText ? 2 : responsiveColumnCount(columns, mobile);
  const midpoint = (column + .5) / columns;
  let lane = Math.floor(midpoint * displayedColumns);
  if (midpoint < .5) lane = Math.min(lane, Math.floor(displayedColumns / 2) - 1);
  if (midpoint > .5) lane = Math.max(lane, Math.ceil(displayedColumns / 2));
  const alignment = mobileText && !alignments?.[column]
    ? columnAlignment(lane, displayedColumns)
    : columnAlignment(column, columns, alignments);

  const start = lane / displayedColumns;
  const end = (lane + 1) / displayedColumns;
  const isText = image.kind === 'text';
  const availableStart = start === .5 ? start + (isText ? inset.text ?? 0 : inset.right ?? 0) : start;
  const availableEnd = end === .5 ? end - (isText ? inset.text ?? 0 : inset.left ?? 0) : end;
  const columnWidth = availableEnd - availableStart;
  const width = Math.max(0, mobile ? columnWidth : Math.min(imageScale(image) / displayedColumns, columnWidth));
  const left = alignedLeft(availableStart, availableEnd, width, alignment);
  const right = left + width;
  return {
    column, lane, displayedColumns, alignment, left, width,
    track: left < .499999 && right > .500001 ? 'spread' : right <= .500001 ? 'left' : 'right',
  };
}

export function blockGap(gap, aboveIsText, belowIsText) {
  return aboveIsText || belowIsText ? gap / 2 : gap;
}

export function gridLayout(page, groupWidth, gap, mobile, padding = {}, measureText = () => 0) {
  const columns = columnCount(page);
  // Divide both column layouts into matching slots, so text and photos never overlap.
  const slots = mobile ? responsiveColumnCount(columns, true) * 2 : columns;
  const previous = Array(slots).fill(null);
  const placements = [];
  let height = 0;
  let endsWithText = false;
  const inset = {
    left: padding.left / groupWidth || 0,
    right: padding.right / groupWidth || 0,
    text: padding.text / groupWidth || 0,
  };
  for (const row of page.rows) {
    for (const image of rowBlocks(row)) {
      const placement = gridPlacement(image, columns, mobile, inset, page.alignments);
      const width = placement.width * groupWidth;
      const imageHeight = image.kind === 'text' ? measureText(image.id, width)
        : width / image.ratio.split('/').map(Number).reduce((x, y) => x / y);
      const span = slots / placement.displayedColumns;
      const first = placement.lane * span;
      const isText = image.kind === 'text';
      let baseline = 0;
      for (let i = first; i < first + span; i++) {
        const above = previous[i];
        if (above) baseline = Math.max(baseline, above.end + blockGap(gap, above.isText, isText));
      }
      const top = baseline + (image.space ?? row.space ?? 0);
      const after = image.afterSpace ?? 0;
      const end = top + imageHeight + after;
      previous.fill({ end, isText }, first, first + span);
      if (end > height) endsWithText = isText;
      else if (end === height) endsWithText ||= isText;
      height = Math.max(height, end);
      placements.push({ ...placement, id: image.id, rowId: row.id, left: placement.left * groupWidth, width, top, after });
    }
  }
  return { placements, height, endsWithText };
}

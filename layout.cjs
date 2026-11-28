'use strict';

const TOOLBAR_HEIGHT = 44;

// Adjacent tiles use the same rounded boundary even when the window has odd dimensions.
function gridLayout(width, height, count) {
  if (!count) return { tiles: [], emptyPane: null };
  const longSide = Math.ceil(Math.sqrt(count));
  const shortSide = Math.ceil(count / longSide);
  const columns = width >= height ? longSide : shortSide;
  const rows = Math.ceil(count / columns);
  const bounds = i => {
    const column = i % columns;
    const row = Math.floor(i / columns);
    const x = Math.floor(column * width / columns);
    const y = Math.floor(row * height / rows);
    return {
      x,
      y: TOOLBAR_HEIGHT + y,
      width: Math.floor((column + 1) * width / columns) - x,
      height: Math.floor((row + 1) * height / rows) - y,
    };
  };
  return {
    tiles: Array.from({ length: count }, (_, i) => bounds(i)),
    emptyPane: count < columns * rows ? bounds(count) : null,
  };
}

function focusLayout(width, height, count, activeIndex) {
  const mainWidth = Math.round(width * 0.7);
  const stripWidth = width - mainWidth;
  const previews = count - 1;
  // Wrap the strip into more columns before a single stack becomes too shallow.
  const columns = Math.min(previews, Math.max(1, Math.ceil(Math.sqrt(previews * stripWidth / Math.max(1, height) / 2.5))));
  const rows = Math.ceil(previews / columns);
  const stripHeight = Math.min(height, Math.floor(rows * stripWidth / columns * 10 / 16));
  const stripTop = TOOLBAR_HEIGHT + Math.floor((height - stripHeight) / 2);
  return Array.from({ length: count }, (_, index) => {
    if (index === activeIndex) return { x: 0, y: TOOLBAR_HEIGHT, width: mainWidth, height };
    const preview = index < activeIndex ? index : index - 1;
    const column = preview % columns;
    const row = Math.floor(preview / columns);
    const x = Math.floor(column * stripWidth / columns);
    const y = Math.floor(row * stripHeight / rows);
    return {
      x: mainWidth + x,
      y: stripTop + y,
      width: Math.floor((column + 1) * stripWidth / columns) - x,
      height: Math.floor((row + 1) * stripHeight / rows) - y,
    };
  });
}

module.exports = { TOOLBAR_HEIGHT, gridLayout, focusLayout };

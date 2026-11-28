'use strict';

const directories = [
  'appearance', 'babylon', 'basis', 'data', 'items', 'lightmaps', 'models', 'music-midi',
  'nav', 'objects', 'sky', 'sounds_extracted', 'spell-effects', 'texture-frames', 'textures', 'vat', 'zones',
];
const extensions = [
  'babylon.gz', 'bin', 'bin.gz', 'basis', 'glb.gz', 'json', 'ktx2', 'mid', 'mp3',
  'nav', 'png', 'sf2', 'version', 'wav', 'webp', 'zip',
];
const directorySet = new Set(directories);
const assetType = new RegExp('\\.(' + extensions.map(ext => ext.replace('.', '\\.')).join('|') + ')$', 'i');

function isAssetPath(name) {
  const parts = name.split('/');
  return parts.length > 1 && directorySet.has(parts[0]) &&
    parts.every(part => /^[a-z0-9_][a-z0-9_. -]*$/i.test(part) && !/[. ]$/.test(part)) &&
    assetType.test(name);
}

module.exports = { directories, extensions, isAssetPath };

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { directories, extensions } = require('./asset-paths.cjs');

const config = { ...require('./package.json').build };
if (process.env.IDLEQUEST_EXTRACTED_ASSETS) {
  const root = fs.realpathSync(process.env.IDLEQUEST_EXTRACTED_ASSETS);
  const version = fs.readFileSync(path.join(root, 'version.txt'), 'utf8').trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('IDLEQUEST_EXTRACTED_ASSETS must point to the extractor output directory.');
  }
  for (const directory of directories) {
    const folder = path.join(root, directory);
    const entry = fs.lstatSync(folder, { throwIfNoEntry: false });
    if (!entry) continue;
    if (!entry.isDirectory() ||
        fs.readdirSync(folder, { recursive: true, withFileTypes: true })
          .some(child => !child.isDirectory() && !child.isFile())) {
      throw new Error('Extractor output must contain ordinary files and directories: ' + folder);
    }
  }
  config.extraResources = [{
    from: root,
    to: 'extracted-assets',
    filter: ['{' + directories.join(',') + '}/**/*.{' + extensions.join(',') + '}'],
  }];
}

module.exports = config;

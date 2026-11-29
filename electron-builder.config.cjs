'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { writeFile } = require('node:fs/promises');
const path = require('node:path');
const { directories, extensions } = require('./asset-paths.cjs');

const config = {
  ...require('./package.json').build,
  async afterAllArtifactBuild({ artifactPaths }) {
    const checksums = [];
    for (const file of artifactPaths) {
      if (!/\.(deb|exe|zip|dmg|AppImage|msi|7z)$/i.test(file)) continue;
      const hash = createHash('sha256');
      for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
      const checksum = file + '.sha256';
      await writeFile(checksum, hash.digest('hex') + '  ' + path.basename(file) + '\n');
      checksums.push(checksum);
    }
    return checksums;
  },
};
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

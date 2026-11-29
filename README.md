# IdleQuest Desktop Client Wrapper

An Electron launcher for [IdleQuest](https://idlequest.net/). It loads the live game and provides tabs, grid and focus layouts, and locally stored sign-in using Electron's secure storage when available. This repo doesn't contain IdleQuest's actual gameplay code, but rather just the wrapper that goes around it for the desktop client. 

[IdleQuest](https://idlequest.net/) is a browser-based recreation of EverQuest with idle-game mechanics.

This repository does not include any files or assets from the EverQuest client. This project is not affiliated with, endorsed by, or connected to Daybreak Game Company LLC or any of its subsidiaries. EverQuest is a registered trademark of Daybreak Game Company LLC.

<img width="2648" height="1768" alt="image" src="https://github.com/user-attachments/assets/2438e583-197e-4ad3-aa20-dbaec03050f9" />
<img width="2648" height="1768" alt="image" src="https://github.com/user-attachments/assets/022160f3-7524-4f8f-897f-b814393e0ad6" />
<img width="2648" height="1768" alt="image" src="https://github.com/user-attachments/assets/60b49422-7d2a-4ed5-86ff-fbc55f9a1d8b" />




## Run locally

Use Node.js 24 or newer. Generate assets from your EverQuest client with the [IdleQuest Extractor](https://github.com/brynnb/idlequest-extractor). Point the wrapper to the extractor's exact `--out-dir`, the directory containing `version.txt`.

```sh
npm ci
export IDLEQUEST_EXTRACTED_ASSETS="/path/to/extractor/output"
npm start
```

In PowerShell, set the path with `$env:IDLEQUEST_EXTRACTED_ASSETS = 'C:\path\to\extractor\output'`. You can also start the wrapper without setting an asset path.

The wrapper uses local files whose size and SHA-256 match the live release manifest. Missing or different files, including custom models, zone data, and web UI artwork, download on demand from IdleQuest and its asset CDN. The game and its normal web cache handle these downloads. An internet connection is required to play.

## Package locally

```sh
npm run build
```

Build on the target operating system for its installer or archive. Outputs go to `dist/`. If `IDLEQUEST_EXTRACTED_ASSETS` is set at build time, the package includes the eligible extracted assets. Without it, the package loads assets online. `npm run build -- --dir` makes an unpacked build for testing.

Each installer or archive gets a matching `.sha256` file in `dist/`. The checksum covers the complete download, including any bundled assets. From the download directory, verify it on Linux with `sha256sum -c <file>.sha256` or on macOS with `shasum -a 256 -c <file>.sha256`. On Windows, run `Get-FileHash -Algorithm SHA256 <file>` and compare the digest with the first field in the checksum file.

Remembered sign-in requires support from the hosted game. Password sign-in is available while that support rolls out.

These self-built packages use a separate application identity and profile from the official IdleQuest desktop client. Rebuild locally to update the wrapper. The hosted game updates independently.

## Test

```sh
npm test
```

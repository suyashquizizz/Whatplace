# WhatPlace

Chrome extension: find where a video or image was shot (city-level geolocation) from the current frame. Works on normal pages and **embedded YouTube/Vimeo** (tab capture).

- **Local (default)**: No API key. Uses the img2loc ONNX model (loaded from the project’s public URL) and runs entirely in the browser.
- **Cloud (Picarta)**: Set your API token in Options for better accuracy. Free tier: e.g. 100 API calls/month at [picarta.ai](https://picarta.ai).

## Install

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select this folder

## Use

1. Open a page with a **video** or **image** (or embedded YouTube/Vimeo).
2. Click the WhatPlace icon and press **Find location**.
3. For embedded players, the extension captures the tab frame automatically (no screenshot needed).

## Options

- **Mode**: Local (no API) or Cloud (Picarta).
- **Picarta API token**: Required for Cloud. Get one at [picarta.ai](https://picarta.ai). Free tier documented there.

## Local model

Local mode uses the [img2loc](https://github.com/fyhuang/img2loc) ONNX model (S2-cell geolocation) and label map. The model is loaded from the author’s public URL at runtime; the label map is bundled in `label_map.js`. No extra setup needed for Local mode.

## Files

- `manifest.json` – Extension config
- `content.js` – Capture from page (Path A) or signal tainted for tab capture
- `service-worker.js` – Tab capture (Path B), Local/Cloud geolocation
- `offscreen.html` / `offscreen.js` – Tab capture frame + placeholder for ONNX
- `popup.html` / `popup.js` – UI
- `options.html` / `options.js` – Mode and API token

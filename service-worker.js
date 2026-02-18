/**
 * WhatPlace service worker.
 * Orchestrates: content script capture, tab capture fallback (Path B), Local (ONNX) vs Cloud (Picarta) geolocation.
 */

const OFFSCREEN_TAB_CAPTURE = 'offscreen.html';
const PICARTA_CLASSIFY = 'https://picarta.ai/classify';

async function getStoredOptions() {
  const o = await chrome.storage.sync.get({ mode: 'local', apiToken: '' });
  return { mode: o.mode || 'local', apiToken: o.apiToken || '' };
}

async function ensureOffscreenDocument(reason, justification) {
  const existing = await chrome.offscreen.hasDocument();
  if (existing) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_TAB_CAPTURE,
    reasons: [reason],
    justification
  });
}

async function closeOffscreenDocument() {
  if (await chrome.offscreen.hasDocument()) {
    await chrome.offscreen.closeDocument();
  }
}

async function tabCaptureFrame(tabId) {
  const streamId = await chrome.tabCapture.getMediaStreamId({
    targetTabId: tabId
  });
  await ensureOffscreenDocument('USER_MEDIA', 'Capture one frame from tab for geolocation');
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      { target: 'offscreen', action: 'tabCapture', streamId },
      (response) => {
        closeOffscreenDocument();
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (response && response.error) {
          reject(new Error(response.message || response.error));
          return;
        }
        resolve(response && response.imageBase64 ? response : null);
      }
    );
  });
}

async function geolocateLocal(imageBase64) {
  await ensureOffscreenDocument('BLOBS', 'Run ONNX inference for local geolocation');
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { target: 'offscreen', action: 'onnxInference', imageBase64 },
      (response) => {
        closeOffscreenDocument();
        if (chrome.runtime.lastError) {
          resolve({ error: 'LOCAL_ERROR', message: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { error: 'LOCAL_NOT_READY', message: 'Local model not loaded. Use Cloud mode in Options.' });
      }
    );
  });
}

async function geolocateCloud(imageBase64OrUrl, apiToken) {
  if (!apiToken) {
    return { error: 'NO_TOKEN', message: 'Set your Picarta API token in Options.' };
  }
  const isUrl = typeof imageBase64OrUrl === 'string' && imageBase64OrUrl.startsWith('http');
  const body = {
    TOKEN: apiToken,
    IMAGE: isUrl ? imageBase64OrUrl : imageBase64OrUrl.replace(/^data:image\/\w+;base64,/, ''),
    TOP_K: 3
  };
  try {
    const res = await fetch(PICARTA_CLASSIFY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 429) return { error: 'RATE_LIMIT', message: 'Picarta rate limit (e.g. 100/month on free tier).' };
      return { error: 'API_ERROR', message: data.message || `HTTP ${res.status}` };
    }
    // Picarta returns topk_predictions_dict: { "1": { address: {city, country, province}, gps: [lat, lon], confidence }, ... }
    let predictions = [];
    const dict = data.topk_predictions_dict;
    if (dict && typeof dict === 'object' && Object.keys(dict).length > 0) {
      predictions = Object.values(dict).map((p) => {
        const addr = p.address || p.Address || {};
        const gps = p.gps || p.GPS;
        return {
          city: addr.city || addr.City,
          admin1: addr.province || addr.Province || addr.admin1 || addr.Admin1,
          country: addr.country || addr.Country,
          lat: Array.isArray(gps) ? gps[0] : (p.lat ?? p.Latitude),
          lon: Array.isArray(gps) ? gps[1] : (p.lon ?? p.Longitude),
          confidence: p.confidence ?? p.Confidence
        };
      });
    }
    // Fallback: top-level fields (ai_lat, ai_lon, city, province, ai_country)
    if (predictions.length === 0 && data.ai_lat != null && data.ai_lon != null) {
      predictions = [{
        city: data.city || data.City,
        admin1: data.province || data.Province || data.admin1,
        country: data.ai_country || data.country || data.Country,
        lat: data.ai_lat,
        lon: data.ai_lon,
        confidence: data.ai_confidence ?? data.confidence
      }];
    }
    return { predictions, mode: 'cloud' };
  } catch (e) {
    return { error: 'NETWORK_ERROR', message: e.message };
  }
}

/** Reverse geocode (lat, lon) via Nominatim to get city, state, country for local results. */
async function reverseGeocode(lat, lon) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json`;
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json', 'User-Agent': 'WhatPlace/1.0 (Chrome extension)' }
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || !data.address) return null;
    const a = data.address;
    return {
      city: a.city || a.town || a.village || a.municipality || a.county || null,
      admin1: a.state || a.region || a.county || null,
      country: a.country || null
    };
  } catch {
    return null;
  }
}

async function getImageBase64(payload) {
  if (payload.imageBase64) return payload.imageBase64;
  if (payload.imageUrl) {
    const res = await fetch(payload.imageUrl, { mode: 'cors' });
    const blob = await res.blob();
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('Failed to read image'));
      r.readAsDataURL(blob);
    });
  }
  return null;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type !== 'GEOLOCATE') return;

  (async () => {
    const tabId = msg.tabId || sender.tab?.id;
    let payload = msg.payload;
    let imageBase64 = null;
    const { mode, apiToken } = await getStoredOptions();

    if (payload && payload.error && payload.captureFailed !== 'tainted') {
      return payload;
    }
    if (payload && (payload.captureFailed === 'tainted' || payload.error === 'NO_MEDIA' || payload.error === 'CAPTURE_ERROR')) {
      if (payload.captureFailed === 'tainted' && tabId) {
        try {
          imageBase64 = await tabCaptureFrame(tabId);
        } catch (e) {
          return { error: 'TAB_CAPTURE_ERROR', message: e.message };
        }
      } else {
        return payload;
      }
    } else if (payload) {
      if (mode === 'cloud' && payload.imageUrl) {
        return await geolocateCloud(payload.imageUrl, apiToken);
      }
      imageBase64 = await getImageBase64(payload);
    }

    if (!imageBase64) {
      return { error: 'NO_IMAGE', message: 'Could not get image. Try another page or use Cloud mode.' };
    }

    if (mode === 'cloud') {
      return await geolocateCloud(imageBase64, apiToken);
    }
    const localResult = await geolocateLocal(imageBase64);
    if (localResult.error) return localResult;
    if (localResult.predictions?.length && localResult.mode === 'local') {
      const p = localResult.predictions[0];
      if (p.lat != null && p.lon != null && !p.city && !p.country) {
        const rev = await reverseGeocode(p.lat, p.lon);
        if (rev) {
          p.city = rev.city;
          p.admin1 = rev.admin1;
          p.country = rev.country;
        }
      }
    }
    return localResult;
  })()
    .then(sendResponse)
    .catch((e) => sendResponse({ error: 'UNKNOWN', message: e.message }));

  return true;
});

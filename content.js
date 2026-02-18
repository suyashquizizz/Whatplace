/**
 * WhatPlace content script – Path A: direct capture from video/img.
 * On tainted canvas, responds with captureFailed: 'tainted' so SW can use tab capture (Path B).
 */

(function () {
  const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp)(\?|$)/i;

  function getLargestVideo() {
    const videos = Array.from(document.querySelectorAll('video')).filter(
      (v) => v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0
    );
    if (videos.length === 0) return null;
    return videos.reduce((a, b) =>
      (a.videoWidth * a.videoHeight) > (b.videoWidth * b.videoHeight) ? a : b
    );
  }

  function getLargestImage() {
    const images = Array.from(document.querySelectorAll('img')).filter(
      (img) => img.naturalWidth > 0 && img.naturalHeight > 0
    );
    if (images.length === 0) return null;
    return images.reduce((a, b) =>
      (a.naturalWidth * a.naturalHeight) > (b.naturalWidth * b.naturalHeight) ? a : b
    );
  }

  function captureVideoFrame(video) {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0);
    try {
      return canvas.toDataURL('image/jpeg', 0.85);
    } catch (e) {
      return null; // tainted
    }
  }

  function isDirectImageUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return IMAGE_EXT.test(url.split('?')[0]);
  }

  function captureImage(img) {
    const url = img.currentSrc || img.src;
    if (isDirectImageUrl(url)) return { imageUrl: url };
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    try {
      return { imageBase64: canvas.toDataURL('image/jpeg', 0.85) };
    } catch (e) {
      return null; // tainted
    }
  }

  function capture() {
    const video = getLargestVideo();
    if (video) {
      const dataUrl = captureVideoFrame(video);
      if (dataUrl) return { type: 'geolocate', payload: { imageBase64: dataUrl, source: 'video' } };
      return { captureFailed: 'tainted' };
    }
    const img = getLargestImage();
    if (img) {
      const result = captureImage(img);
      if (result) {
        if (result.imageUrl) return { type: 'geolocate', payload: { imageUrl: result.imageUrl, source: 'image' } };
        return { type: 'geolocate', payload: { imageBase64: result.imageBase64, source: 'image' } };
      }
      return { captureFailed: 'tainted' };
    }
    return { error: 'NO_MEDIA', message: 'No video or image found on this page.' };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type !== 'CAPTURE_AND_GEOLOCATE') return;
    try {
      const result = capture();
      sendResponse(result);
    } catch (e) {
      sendResponse({ error: 'CAPTURE_ERROR', message: e.message });
    }
    return true;
  });
})();

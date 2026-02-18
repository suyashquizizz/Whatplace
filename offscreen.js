/**
 * WhatPlace offscreen document.
 * Handles: (1) tab capture – draw one frame from stream, return base64.
 *          (2) ONNX inference – img2loc model (public URL) + label map.
 */

(function () {
  const IMG2LOC_MODEL_URL = 'https://pub-019cfa8857ec42a6a0135120aa585246.r2.dev/exports/s2cell_ml_tvit_release0.onnx';
  const INPUT_SIZE = 224;
  let ortSession = null;

  function tabCaptureFrame(streamId) {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;

      navigator.mediaDevices.getUserMedia({
        video: {
          mandatory: {
            chromeMediaSource: 'tab',
            chromeMediaSourceId: streamId
          }
        },
        audio: false
      }).then((mediaStream) => {
        stream = mediaStream;
        video.srcObject = mediaStream;
        video.onloadeddata = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(video, 0, 0);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
            mediaStream.getTracks().forEach((t) => t.stop());
            resolve({ imageBase64: dataUrl });
          } catch (e) {
            mediaStream.getTracks().forEach((t) => t.stop());
            reject(e);
          }
        };
        video.onerror = () => {
          mediaStream.getTracks().forEach((t) => t.stop());
          reject(new Error('Video load error'));
        };
      }).catch(reject);
    });
  }

  function imageDataToTensor(imageData) {
    const { data, width, height } = imageData;
    const mean = [0.485, 0.456, 0.406];
    const std = [0.229, 0.224, 0.225];
    const red = [], green = [], blue = [];
    for (let i = 0; i < data.length; i += 4) {
      red.push((data[i] / 255 - mean[0]) / std[0]);
      green.push((data[i + 1] / 255 - mean[1]) / std[1]);
      blue.push((data[i + 2] / 255 - mean[2]) / std[2]);
    }
    const transposed = new Float32Array(red.length + green.length + blue.length);
    transposed.set(red, 0);
    transposed.set(green, red.length);
    transposed.set(blue, red.length + green.length);
    return new ort.Tensor('float32', transposed, [1, 3, height, width]);
  }

  function labelsToLatLng(labelsArray) {
    const LABEL_MAP = window.LABEL_MAP;
    if (!LABEL_MAP || labelsArray.length === 0) return null;
    const labelsSet = new Set(labelsArray);
    const labelToParents = new Map();
    for (const outputLabel of labelsArray) {
      labelToParents.set(outputLabel, 0);
      const cellObj = LABEL_MAP.get(outputLabel);
      if (cellObj && cellObj.ancestors) {
        for (const ancestorLabel of cellObj.ancestors) {
          if (labelsSet.has(ancestorLabel)) {
            labelToParents.set(outputLabel, labelToParents.get(outputLabel) + 1);
          }
        }
      }
    }
    const sortedLabels = labelsArray.slice().sort((a, b) => {
      const parentsA = labelToParents.get(a) || 0;
      const parentsB = labelToParents.get(b) || 0;
      if (parentsA === parentsB) {
        const cellA = LABEL_MAP.get(a);
        const cellB = LABEL_MAP.get(b);
        return (cellA && cellB) ? cellA.level - cellB.level : 0;
      }
      return parentsB - parentsA;
    });
    const cell = LABEL_MAP.get(sortedLabels[0]);
    return cell ? { lat: cell.lat, lng: cell.lng } : null;
  }

  function waitForOrt() {
    return new Promise((resolve) => {
      if (window.ort) return resolve();
      const t = setInterval(() => {
        if (window.ort) {
          clearInterval(t);
          resolve();
        }
      }, 20);
    });
  }

  async function runOnnxInference(imageBase64) {
    await waitForOrt();
    const ort = window.ort;
    if (!ort) {
      return { error: 'LOCAL_NOT_READY', message: 'ONNX runtime not loaded.' };
    }
    if (!window.LABEL_MAP) {
      return { error: 'LOCAL_NOT_READY', message: 'Label map not loaded.' };
    }
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = imageBase64;
    });
    const canvas = document.createElement('canvas');
    canvas.width = INPUT_SIZE;
    canvas.height = INPUT_SIZE;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, INPUT_SIZE, INPUT_SIZE);
    const imageData = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE);
    const inputTensor = imageDataToTensor(imageData);
    if (!ortSession) {
      ortSession = await ort.InferenceSession.create(IMG2LOC_MODEL_URL, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all'
      });
    }
    const feeds = { [ortSession.inputNames[0]]: inputTensor };
    const results = await ortSession.run(feeds);
    const outputTensor = results[ortSession.outputNames[0]];
    const outputData = await outputTensor.getData();
    const labelsArray = [];
    for (let i = 0; i < outputData.length; i++) {
      if (outputData[i] >= 0.5) labelsArray.push(i);
    }
    const latLng = labelsToLatLng(labelsArray);
    if (!latLng) {
      return { predictions: [], mode: 'local' };
    }
    return {
      predictions: [{ lat: latLng.lat, lon: latLng.lng, city: null, country: null }],
      mode: 'local'
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.target !== 'offscreen') return;

    if (msg.action === 'tabCapture' && msg.streamId) {
      tabCaptureFrame(msg.streamId)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: 'TAB_CAPTURE_ERROR', message: e.message }));
    } else if (msg.action === 'onnxInference' && msg.imageBase64) {
      runOnnxInference(msg.imageBase64)
        .then(sendResponse)
        .catch((e) => sendResponse({ error: 'LOCAL_ERROR', message: e.message }));
    } else {
      sendResponse({ error: 'UNKNOWN_ACTION' });
    }
    return true;
  });
})();

(function () {
  const findBtn = document.getElementById('find');
  const statusEl = document.getElementById('status');
  const resultsEl = document.getElementById('results');

  function setStatus(text, isError) {
    statusEl.textContent = text || '';
    statusEl.className = isError ? 'error' : '';
  }

  function clearResults() {
    resultsEl.innerHTML = '';
  }

  function showPredictions(predictions, mode) {
    clearResults();
    if (!predictions || predictions.length === 0) {
      resultsEl.innerHTML = '<li class="meta">No location predicted.</li>';
      return;
    }
    const modeLabel = mode === 'cloud' ? ' (Cloud)' : ' (Local)';
    predictions.forEach((p) => {
      const li = document.createElement('li');
      const parts = [p.city, p.admin1, p.country].filter(Boolean);
      const label = parts.length ? parts.join(', ') : (p.lat != null && p.lon != null ? 'Approx. coordinates' : 'Unknown');
      li.innerHTML = '<strong>' + label + modeLabel + '</strong>' +
        (p.lat != null && p.lon != null ? '<span class="meta">' + p.lat.toFixed(4) + ', ' + p.lon.toFixed(4) + '</span>' : '');
      resultsEl.appendChild(li);
    });
  }

  function showError(message) {
    clearResults();
    const li = document.createElement('li');
    li.className = 'error';
    li.textContent = message;
    resultsEl.appendChild(li);
  }

  document.getElementById('options').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  findBtn.addEventListener('click', async () => {
    findBtn.disabled = true;
    setStatus('Capturing…');
    clearResults();

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id) {
        setStatus('No active tab.', true);
        findBtn.disabled = false;
        return;
      }

      let captureResult;
      try {
        captureResult = await chrome.tabs.sendMessage(tab.id, { type: 'CAPTURE_AND_GEOLOCATE' });
      } catch (e) {
        captureResult = { error: 'CAPTURE_ERROR', message: 'Page may not allow extension. Try refreshing or use a different page.' };
      }

      setStatus('Finding location…');

      const geolocatePayload = captureResult.captureFailed
        ? { captureFailed: captureResult.captureFailed }
        : captureResult.type === 'geolocate'
          ? captureResult.payload
          : captureResult;

      const result = await chrome.runtime.sendMessage({
        type: 'GEOLOCATE',
        tabId: tab.id,
        payload: geolocatePayload
      });

      setStatus('');
      if (result.error) {
        showError(result.message || result.error);
      } else if (result.predictions) {
        showPredictions(result.predictions, result.mode);
      } else {
        showError('No result.');
      }
    } catch (e) {
      setStatus('', true);
      showError(e.message || 'Something went wrong.');
    }
    findBtn.disabled = false;
  });
})();

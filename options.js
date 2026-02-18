(function () {
  const modeEl = document.getElementById('mode');
  const tokenEl = document.getElementById('token');
  const tokenRow = document.getElementById('tokenRow');
  const saveBtn = document.getElementById('save');
  const savedEl = document.getElementById('saved');

  function showTokenRow(show) {
    tokenRow.style.display = show ? 'block' : 'none';
  }

  chrome.storage.sync.get({ mode: 'local', apiToken: '' }, (o) => {
    modeEl.value = o.mode || 'local';
    tokenEl.value = o.apiToken || '';
    showTokenRow(modeEl.value === 'cloud');
  });

  modeEl.addEventListener('change', () => showTokenRow(modeEl.value === 'cloud'));

  saveBtn.addEventListener('click', () => {
    const mode = modeEl.value;
    const apiToken = tokenEl.value.trim();
    chrome.storage.sync.set({ mode, apiToken }, () => {
      savedEl.style.display = 'block';
      setTimeout(() => { savedEl.style.display = 'none'; }, 2000);
    });
  });
})();

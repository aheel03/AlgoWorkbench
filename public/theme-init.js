// Apply the saved appearance before the stylesheet paints to avoid a dark flash.
try {
  const saved = localStorage.getItem('awb-theme');
  document.documentElement.dataset.theme = ['dark', 'light', 'cobalt2', 'evergreen', 'parchment'].includes(saved) ? saved : 'dark';
} catch { document.documentElement.dataset.theme = 'dark'; }

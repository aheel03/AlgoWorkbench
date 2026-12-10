export const MAX_SESSION_EVENTS = 5000;
export const sessionPages = [
  'ide', 'stress', 'whiteboard', 'tools', 'graph', 'visualizer', 'templates',
  'library', 'community', 'forum', 'profile', 'account', 'formulas', 'ncr-mod',
  'binary-exponentiation', 'time-complexity', 'prime-checker', 'calculator',
];

export const buttonActions = [
  'Run code', 'Stop', 'Save solution', 'Export', 'Reset code', 'Import code',
  'Save as template', 'Copy code', 'Save template', 'New template', 'Open in IDE',
  'Search public templates', 'Auto arrange', 'Shake', 'Gravity ON', 'Gravity OFF',
  'Open in Whiteboard', 'First step', 'Previous step', 'Next step', 'Last step',
  'Play', 'Pause', 'Undo', 'Redo', 'Close dialog',
];

export const navigationKeys = [
  'Tab', 'Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete',
];

export const sessionActions = [
  'Page opened', 'Button pressed', 'Link opened', 'Control clicked', 'Key pressed',
  ...buttonActions, ...navigationKeys.map(key => `Key: ${key}`),
];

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
  'Online IDE', 'Stress Lab', 'Whiteboard', 'Tools', 'Template Vault', 'My solutions',
  'Community', 'Forum', 'My account', 'Quick start guide', 'Show sidebar', 'Hide sidebar',
  'Graph Editor', 'Algo Visualizer', 'Formula list', 'nCr mod', 'Binary exponentiation',
  'Time complexity', 'Prime checker', 'General calculator',
  'Run stress test', 'Export graph', 'Fit to screen', 'Fix all nodes',
  'Unfix all nodes', 'Arrange as tree', 'Zoom in', 'Zoom out', 'Copy output',
  'New board', 'Save board', 'Draw', 'Select', 'Rectangle', 'Ellipse', 'Line', 'Arrow',
  'Text', 'Eraser', 'Solutions', 'Templates', 'Whiteboards', 'Posts', 'Session logs',
  'Copy profile link', 'Manage my account', 'Download JSON', 'Sign out',
  'Website theme', 'Editor theme', 'Programming language', 'Graph edge list',
  'Custom input', 'Source code', 'Algorithm input', 'Board background', 'Snap',
];

export const navigationKeys = [
  'Tab', 'Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete', 'Insert', 'Space',
];

export const shortcutKeys = ['Enter', 'S', 'Z', 'Y', 'D'];
const shortcuts = ['Ctrl', 'Meta'].flatMap(modifier =>
  shortcutKeys.flatMap(key => [`${modifier}+${key}`, `${modifier}+Shift+${key}`]),
);

export const sessionActions = [
  'Page opened', 'Button pressed', 'Link opened', 'Control clicked', 'Key pressed',
  ...buttonActions, ...navigationKeys.map(key => `Key: ${key}`),
  ...shortcuts.map(key => `Key: ${key}`),
  ...buttonActions.flatMap(label => [`Link: ${label}`, `Control: ${label}`]),
];

export function sessionEventDetails(action) {
  if (action === 'Key pressed') return { type: 'keypress', redacted: true };
  if (action.startsWith('Key: ')) return { type: 'keypress', key: action.slice(5) };
  if (action.startsWith('Link: ')) return { type: 'link', link: action.slice(6) };
  if (action.startsWith('Control: ')) return { type: 'control', control: action.slice(9) };
  if (buttonActions.includes(action)) return { type: 'button', button: action };
  if (action === 'Button pressed') return { type: 'button' };
  if (action === 'Link opened') return { type: 'link' };
  if (action === 'Control clicked') return { type: 'control' };
  return { type: 'navigation' };
}

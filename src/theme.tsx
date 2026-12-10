import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { Palette } from 'lucide-react';

export const themes = {
  dark: 'Dark', light: 'Light', cobalt2: 'Cobalt2', evergreen: 'Evergreen', parchment: 'Parchment',
} as const;
export type Theme = keyof typeof themes;
const ThemeContext = createContext<{ theme: Theme; setTheme: (theme: Theme) => void }>({ theme: 'dark', setTheme: () => {} });
export const useTheme = () => useContext(ThemeContext);
export const themeColor = (property: string) => getComputedStyle(document.documentElement).getPropertyValue(property).trim();

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, select] = useState<Theme>(() => {
    const initial = document.documentElement.dataset.theme;
    return initial && Object.hasOwn(themes, initial) ? initial as Theme : 'dark';
  });
  function setTheme(next: Theme) {
    document.documentElement.dataset.theme = next;
    select(next);
  }
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor('--bg'));
    try { localStorage.setItem('awb-theme', theme); } catch { /* The selection still applies to this page. */ }
  }, [theme]);
  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function ThemePicker() {
  const { theme, setTheme } = useTheme();
  return <label className="button secondary theme-toggle" title="Website theme">
    <Palette size={16} aria-hidden="true" />
    <select aria-label="Website theme" value={theme} onChange={event => setTheme(event.target.value as Theme)}>
      {Object.entries(themes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
  </label>;
}

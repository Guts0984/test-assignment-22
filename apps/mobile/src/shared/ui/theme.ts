export type Scheme = 'light' | 'dark';

const palettes = {
  light: {
    background: '#f6f7f9',
    surface: '#ffffff',
    text: '#14181f',
    muted: '#545d6b',
    border: '#d5dae1',
    primary: '#1d5fd1',
    onPrimary: '#ffffff',
    danger: '#b3261e',
    positive: '#146c2e',
    warning: '#7a4f01',
  },
  dark: {
    background: '#101418',
    surface: '#1a2027',
    text: '#f2f4f7',
    muted: '#a9b3c1',
    border: '#333c47',
    primary: '#8ab4ff',
    onPrimary: '#08172f',
    danger: '#ffb4ab',
    positive: '#7fd89a',
    warning: '#f2c14e',
  },
} as const;

export type Palette = Record<keyof typeof palettes.light, string>;
export const palette = (scheme: Scheme): Palette => palettes[scheme];
export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24 } as const;

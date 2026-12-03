export type Scheme = 'light' | 'dark';

const palettes = {
  light: { background: '#ffffff', text: '#14181f' },
  dark: { background: '#101418', text: '#f2f4f7' },
} as const;

export const palette = (scheme: Scheme) => palettes[scheme];

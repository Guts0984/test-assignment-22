import { pathFromNotification, toAppPath } from '../deep-links/parse';

const group = '33333333-3333-4333-8333-333333333333';
const expense = '55555555-5555-4555-8555-555555555555';
const code = 'a'.repeat(43);

describe('deep links', () => {
  it.each([
    [`kitty://invite/${code}`, `/invite/${code}`],
    [`http://localhost:8080/i/${code}`, `/invite/${code}`],
    [`/i/${code}`, `/invite/${code}`],
    [`kitty://group/${group}`, `/group/${group}`],
    [`kitty://group/${group}/expense/${expense}`, `/group/${group}/expense/${expense}`],
  ])('opens %s', (link, path) => {
    expect(toAppPath(link)).toBe(path);
  });

  it.each([
    'kitty://group/../..',
    `kitty://group/${group}/expense/abc`,
    `kitty://group/${group}/expense/${expense}/delete`,
    'kitty://invite/<script>',
    `kitty://invite/${code}/extra`,
    'javascript:alert(1)',
    'kitty://sign-in?next=evil',
    '',
    `kitty://group/${'x'.repeat(10_000)}`,
  ])('sends %s to a safe screen', (link) => {
    expect(toAppPath(link)).toBe('/');
  });

  it('reads the link of a push, and nothing else', () => {
    const url = `kitty://group/${group}/expense/${expense}`;
    const path = `/group/${group}/expense/${expense}`;
    expect(pathFromNotification({ url })).toBe(path);
    expect(pathFromNotification({ body: { url } })).toBe(path);
    for (const bad of [
      null,
      5,
      {},
      { url: 7 },
      { url: 'https://evil.example' },
      { url: 'kitty://x' },
    ]) {
      expect(pathFromNotification(bad)).toBeUndefined();
    }
  });
});

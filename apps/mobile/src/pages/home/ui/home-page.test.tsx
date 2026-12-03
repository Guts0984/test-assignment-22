import { render, screen } from '@testing-library/react-native';
import { HomePage } from './home-page';

describe('HomePage', () => {
  it('renders the app title', async () => {
    await render(<HomePage />);
    expect(screen.getByRole('header', { name: 'Kitty' })).toBeTruthy();
  });
});

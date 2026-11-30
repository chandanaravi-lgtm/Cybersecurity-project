import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../services', () => ({
  authService: { session: vi.fn().mockResolvedValue({ authenticated: false, user: null }), login: vi.fn() },
}));

import { AuthProvider } from '../contexts/AuthContext';
import { ToastProvider } from '../components/ui/Toast';
import { LoginPage } from '../features/auth/LoginPage';

function renderLogin() {
  return render(
    <MemoryRouter>
      <AuthProvider><ToastProvider><LoginPage /></ToastProvider></AuthProvider>
    </MemoryRouter>,
  );
}

describe('LoginPage', () => {
  it('shows field-level validation before calling the API', async () => {
    renderLogin();
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
  });

  it('offers only sign in, sign up and forgot password, with no credentials or hints', () => {
    const { container } = renderLogin();
    expect(screen.getByRole('button', { name: /^sign in$/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /create an account/i })).toHaveAttribute('href', '/register');
    expect(screen.getByRole('link', { name: /forgot password/i })).toHaveAttribute('href', '/forgot-password');
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/demo|demonstration|@promptshield\.example|password:/i);
    expect(screen.queryByRole('button', { name: /administrator|security tester|security reviewer/i })).toBeNull();
  });

  it('labels the password visibility toggle', () => {
    renderLogin();
    expect(screen.getByRole('button', { name: 'Show password' })).toBeInTheDocument();
  });
});

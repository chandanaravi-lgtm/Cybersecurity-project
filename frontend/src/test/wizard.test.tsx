import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const create = vi.fn();
vi.mock('../services/applications', () => ({
  providerService: { enabled: vi.fn().mockResolvedValue([]) },
  applicationService: { create: (...a: unknown[]) => create(...a), testConnection: vi.fn() },
}));

import { ToastProvider } from '../components/ui/Toast';
import { AddApplicationPage } from '../features/applications/AddApplicationPage';

const renderWizard = () => render(<MemoryRouter><ToastProvider><AddApplicationPage /></ToastProvider></MemoryRouter>);
const next = () => fireEvent.click(screen.getByRole('button', { name: /continue/i }));

describe('Add application wizard', () => {
  it('requires a name before leaving the first step', () => {
    renderWizard();
    next();
    expect(screen.getByText('Enter a name of at least 2 characters.')).toBeInTheDocument();
    expect(screen.getByText(/Step 1 of 6/)).toBeInTheDocument();
  });

  it('asks for an environment variable name, not a key, for custom bearer auth', () => {
    renderWizard();
    fireEvent.change(screen.getByLabelText(/application name/i), { target: { value: 'Custom target' } });
    next();
    fireEvent.click(screen.getByLabelText(/approved custom target/i));
    next();
    fireEvent.change(screen.getByLabelText(/endpoint base url/i), { target: { value: 'https://models.example.com/v1' } });
    fireEvent.change(screen.getByLabelText(/model name/i), { target: { value: 'demo' } });
    next();
    fireEvent.change(screen.getByLabelText(/authentication method/i), { target: { value: 'bearer_env' } });
    fireEvent.change(screen.getByLabelText(/environment variable name/i), { target: { value: 'sk-live-not-a-name' } });
    next();
    expect(screen.getByText(/Never paste the key itself/)).toBeInTheDocument();
  });

  it('blocks registration until authorisation is confirmed and never submits early', () => {
    renderWizard();
    fireEvent.change(screen.getByLabelText(/application name/i), { target: { value: 'Sample' } });
    next(); next(); next(); next();
    expect(screen.getByText(/Step 5 of 6/)).toBeInTheDocument();
    next();
    expect(screen.getByText(/must confirm authorisation/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    next();
    expect(screen.getByRole('button', { name: /save and test connection/i })).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });
});

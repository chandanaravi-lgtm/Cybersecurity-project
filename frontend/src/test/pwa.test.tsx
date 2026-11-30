import { act, fireEvent, render, screen } from '@testing-library/react';

import { UpdatePrompt } from '../pwa/UpdatePrompt';
import { OfflineScreen } from '../pwa/OfflineScreen';
import { __test } from '../pwa/serviceWorker';

describe('update prompt', () => {
  afterEach(() => __test.reset());

  it('is hidden until a new version is waiting', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByText(/new version/i)).toBeNull();
    act(() => __test.set({ updateReady: true }));
    expect(screen.getByText('A new version of PromptShield AI is available.')).toBeInTheDocument();
  });

  it('asks the waiting worker to take over only when the user agrees', async () => {
    const postMessage = vi.fn();
    __test.setWaiting({ postMessage } as unknown as ServiceWorker);
    render(<UpdatePrompt />);
    act(() => __test.set({ updateReady: true }));
    expect(postMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reload to update' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('can be postponed', async () => {
    render(<UpdatePrompt />);
    act(() => __test.set({ updateReady: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByText(/new version/i)).toBeNull();
  });
});

describe('offline screen', () => {
  it('explains that nothing is stored offline and offers a retry', async () => {
    const retry = vi.fn();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    render(<OfflineScreen onRetry={retry} retrying={false} />);
    expect(screen.getByRole('heading', { name: 'You are offline' })).toBeInTheDocument();
    expect(screen.getByText(/Nothing is stored offline/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  });
});

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const review = vi.fn();
vi.mock('../services/findings', () => ({ findingService: { review: (...a: unknown[]) => review(...a) } }));

import { ToastProvider } from '../components/ui/Toast';
import { ReviewPanel } from '../features/findings/FindingPanels';
import type { FindingDetail, FindingMeta } from '../services/findings';

const meta: FindingMeta = {
  review_statuses: {}, remediation_statuses: {}, severities: ['Critical', 'High', 'Medium', 'Low'],
  decisions: ['confirm', 'modify_severity', 'false_positive', 'dismiss', 'request_investigation', 'verify_retest', 'comment'],
  reason_required: ['dismiss', 'false_positive', 'modify_severity'], manual_remediation: [], reviewers: [],
};
const finding = { id: 7, severity: 'High', auto_severity: 'High', review_status: 'pending_review', retests: [] } as unknown as FindingDetail;
const renderPanel = (f = finding) => render(<MemoryRouter><ToastProvider><ReviewPanel f={f} meta={meta} onSaved={vi.fn()} /></ToastProvider></MemoryRouter>);
const save = () => screen.getByRole('button', { name: /save review decision/i });

describe('Review panel', () => {
  it('requires a reason before a false positive can be saved', () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText('Decision'), { target: { value: 'false_positive' } });
    expect(save()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Expected public document.' } });
    expect(save()).toBeEnabled();
  });

  it('previews the severity change and keeps the automated value', () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText('Decision'), { target: { value: 'modify_severity' } });
    fireEvent.change(screen.getByLabelText(/Revised severity/), { target: { value: 'Low' } });
    expect(screen.getByText(/automated High is kept/)).toBeInTheDocument();
    expect(save()).toBeDisabled(); // reason still missing
  });

  it('offers verification only after a passed retest of the same test version', () => {
    renderPanel();
    expect(screen.queryByRole('option', { name: /verify passed retest/i })).toBeNull();
    renderPanel({ ...finding, review_status: 'resolved', retests: [{ id: 1, scan_id: 3, outcome: 'PASS', reproduced: false, same_test_version: true, target_mode: 'protected', created_at: '' }] } as FindingDetail);
    expect(screen.getAllByRole('option', { name: /verify passed retest/i }).length).toBe(1);
  });
});

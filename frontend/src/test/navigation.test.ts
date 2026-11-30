import { describe, expect, it } from 'vitest';
import { CURRENT_PHASE, findNavItem, navFor } from '../app/navigation';
import { passwordProblem } from '../utils/validation';

describe('role-aware navigation', () => {
  it('gives each role its own workspace entries', () => {
    const tester = navFor('security_tester').map((i) => i.to);
    const reviewer = navFor('security_reviewer').map((i) => i.to);
    const admin = navFor('administrator').map((i) => i.to);
    expect(tester).toContain('/scans');
    expect(tester).not.toContain('/admin/users');
    expect(reviewer).toContain('/review');
    expect(reviewer).toContain('/scans'); // read-only access to inspect results
    expect(reviewer).not.toContain('/scans/new');
    expect(reviewer).not.toContain('/applications');
    expect(admin).toContain('/admin/users');
    expect(admin).toContain('/admin/audit');
  });

  it('resolves nested paths to the closest item', () => {
    expect(findNavItem('security_reviewer', '/review/assigned')?.label).toBe('Assigned findings');
    expect(findNavItem('security_tester', '/scans/42')?.label).toBe('Security scans');
  });

  it('delivers every navigation module by the current phase', () => {
    for (const role of ['administrator', 'security_tester', 'security_reviewer'] as const) {
      expect(navFor(role).filter((i) => i.phase > CURRENT_PHASE)).toEqual([]);
    }
    expect(navFor('security_tester').map((i) => i.to)).toEqual(expect.arrayContaining(['/rag', '/agents']));
  });
});

describe('password policy mirror', () => {
  it('matches backend rules', () => {
    expect(passwordProblem('short1')).not.toBeNull();
    expect(passwordProblem('onlyletterslong')).not.toBeNull();
    expect(passwordProblem('Str0ngPassword')).toBeNull();
  });
});

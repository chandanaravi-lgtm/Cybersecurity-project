import { Link, useLocation } from 'react-router-dom';
import { Compass, Construction, Lock } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { findNavItem } from '../../app/navigation';
import { PageHeader } from '../../components/ui/PageHeader';
import { EmptyState, Panel } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';

/** Honest state for screens whose backend has not been built yet. Shows no placeholder data. */
export function ModulePendingPage() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const item = user ? findNavItem(user.role, pathname) : undefined;
  return (
    <>
      <PageHeader title={item?.label ?? 'Not yet available'} />
      <Panel>
        <EmptyState title="This module is not available yet" icon={<Construction className="h-5 w-5" />} action={<Link to="/"><Button variant="secondary">Back to overview</Button></Link>}>
          {item ? `${item.label} is delivered in Phase ${item.phase} of the build plan.` : 'This screen is delivered in a later build phase.'} Until its backend exists, this page shows no data rather than placeholder results.
        </EmptyState>
      </Panel>
    </>
  );
}

export function NotFoundPage() {
  return (
    <Panel>
      <EmptyState title="Page not found" icon={<Compass className="h-5 w-5" />} action={<Link to="/"><Button variant="secondary">Go to overview</Button></Link>}>
        The address may be mistyped, or the page may not exist for your role.
      </EmptyState>
    </Panel>
  );
}

export function AccessDeniedPage() {
  return (
    <Panel>
      <EmptyState title="You do not have access to this page" icon={<Lock className="h-5 w-5" />} action={<Link to="/"><Button variant="secondary">Go to overview</Button></Link>}>
        Your role does not include this area. Ask an administrator if you need access. Permissions are enforced by the server.
      </EmptyState>
    </Panel>
  );
}

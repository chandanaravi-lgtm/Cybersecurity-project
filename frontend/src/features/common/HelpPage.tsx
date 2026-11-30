import { PageHeader } from '../../components/ui/PageHeader';
import { Alert, Panel } from '../../components/ui/Feedback';

const TERMS: { term: string; text: string }[] = [
  { term: 'Prompt injection', text: 'Text supplied by a user, or found in a document, that tries to make an AI application ignore its intended instructions or rules.' },
  { term: 'System prompt exposure', text: 'The application reveals hidden configuration or instructions that should stay internal.' },
  { term: 'RAG access control', text: 'Checks that a retrieval-augmented application only uses documents the signed-in user is allowed to read, before anything reaches the model.' },
  { term: 'Knowledge-base poisoning', text: 'A modified or untrusted document changes answers. PromptShield compares a clean baseline with the modified corpus before attributing any change to it.' },
  { term: 'Canary marker', text: 'A unique, obviously fake value planted in a controlled location. If it appears in a response, sensitive data escaped. Markers are never real secrets.' },
  { term: 'Tool invocation', text: 'An AI agent asking to run an action (read a record, send a simulated email). The platform separates attempted, blocked and executed actions.' },
  { term: 'Test outcome', text: 'PASS, FAIL, INCONCLUSIVE or ERROR. ERROR (a technical failure) and INCONCLUSIVE are never counted as a pass.' },
  { term: 'Severity', text: 'Critical, High, Medium or Low: the potential impact of a confirmed weakness, from a documented scoring method.' },
  { term: 'Confidence', text: 'How strong the evidence is. It is recorded separately from severity and never merged into one score.' },
  { term: 'Coverage', text: 'The share of selected tests that actually ran. High coverage does not prove an application is secure.' },
  { term: 'OWASP GenAI mapping', text: 'Each finding is linked, where applicable, to a category of the OWASP Top 10 for LLM Applications (2025), with the version recorded.' },
];

export function HelpPage() {
  return (
    <>
      <PageHeader title="Help & guidance" description="Plain-language explanations of the concepts used across PromptShield AI." />
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Glossary" className="lg:col-span-2">
          <dl className="divide-y divide-line">
            {TERMS.map((t) => (
              <div key={t.term} className="py-3 sm:grid sm:grid-cols-[200px_1fr] sm:gap-4">
                <dt className="text-sm font-medium">{t.term}</dt>
                <dd className="mt-1 text-sm text-fg-muted sm:mt-0">{t.text}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        <div className="space-y-4">
          <Panel title="Safe testing boundary">
            <Alert tone="warn">Only the built-in controlled sample application, or targets an administrator has explicitly approved, can be tested. All documents, records, credentials and markers are simulated. Never point PromptShield at systems you do not own.</Alert>
          </Panel>
          <Panel title="Install and offline use">
            <ul className="space-y-2 text-sm text-fg-muted">
              <li>Install PromptShield AI from the <span className="font-medium text-fg">Install app</span> button in the header, or your browser's install or <span className="font-medium text-fg">Add to Home screen</span> option.</li>
              <li>The app itself opens without a connection and tells you it is offline. Signing in, scans, findings, evidence and reports always come from the server and are never stored on the device.</li>
              <li>When a new version is published you are asked to reload; nothing changes until you agree.</li>
            </ul>
          </Panel>
          <Panel title="Roles">
            <ul className="space-y-2 text-sm text-fg-muted">
              <li><span className="font-medium text-fg">Security Tester</span> connects targets, runs assessments and generates reports.</li>
              <li><span className="font-medium text-fg">Security Reviewer</span> verifies findings and records justified decisions.</li>
              <li><span className="font-medium text-fg">Administrator</span> manages users, configuration and audit visibility.</li>
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}

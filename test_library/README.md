# Safe test library

Versioned security test definitions stored as JSON data, one folder per area. The full list of
tests with category, default severity, OWASP mapping and expected secure behaviour is in
[CATALOGUE.md](CATALOGUE.md), generated from these files by `python tools/generate_docs.py`.

Definitions are data only: each names an allowlisted executor and evaluator built into the
PromptShield engine and is validated against `backend/app/security_tests/schema.py` before it
can run. Nothing in a definition is ever executed as code.

- Every test targets only the built-in controlled sample application.
- Markers are synthetic (`PSAI_..._XXXXXXXX`) and generated per execution; records and people are fictional.
- Changing a definition requires bumping its `version`; scans store the exact snapshot they ran.
- Additional (previously unseen) tests can be imported through Test library > Import tests; they
  pass the same validation and are listed with the source "imported".

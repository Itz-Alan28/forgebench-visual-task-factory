# Contributing to ForgeBench
## Local checks
```bash
npm run check
npm test
```
## Adding a challenge recipe
A recipe belongs in `server/recipes.js` and must include:
- A stable, unique `id`.
- A `kind` (`feature`, `bugfix` or `refactor`).
- A compatibility predicate that checks source signals before the recipe is offered.
- A specific task title and summary.
- Requirements and objectively testable acceptance criteria.
- A trusted reference implementation and its project-relative path.
- A test suite written with Node's built-in `node:test` API.
- Public test descriptions and an accurate hidden-test count.
Recipe quality gates:
1. The original compatible baseline must fail at least one intended test.
2. The reference implementation must pass every test.
3. Tests must be deterministic and avoid network access, wall-clock dependence and external services.
4. Include invalid-input and edge-case checks, not only a happy path.
5. Repeated project content + recipe + difficulty label + seed must retain the same challenge ID and deterministic key.
6. Do not mark an unsupported repository as compatible just to increase the number of generated tasks.
## Security rules
- Never run an uploaded project directly on the ForgeBench host.
- Do not use `eval`, `Function`, shell interpolation or dynamic imports on uploaded source.
- Keep path validation, size limits and Docker resource limits intact.
- Do not commit `.env` files, API keys, generated local `data/`, or personal test repositories.
## Pull request checklist
- [ ] `npm run check` passes.
- [ ] `npm test` passes.
- [ ] Baseline failure is intentional and documented.
- [ ] Reference solution passes the full test suite.
- [ ] Unsupported input is rejected clearly.
- [ ] Any new UI control works on mobile and keyboard navigation.
- [ ] Documentation reflects actual implemented behavior.

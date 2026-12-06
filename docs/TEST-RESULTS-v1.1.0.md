# ForgeBench v1.1.0 verification report
## Build checks
| Check | Result | Evidence |
|---|---|---|
| Node syntax checks | PASS | `npm run check` |
| Automated tests | PASS | `npm test`: 68 passed, 0 failed |
| Generated Harbor task TOML | PASS | All three parsed with Python `tomllib` |
| Generated shell syntax | PASS | `bash -n` on test and solution scripts for all three adapters |
| Click reference contract | PASS | 5 Python tests with Click 8.1.8 |
| Click baseline negative control | PASS (expected fail) | With the generated helper absent, the verifier test exits non-zero; with the  reference file present, all five tests pass || Local API health | PASS | `GET /api/health` returned `ok: true`, version `1.1.0` || Repository allowlist | PASS | Live API returned Click, Zod and JsonCpp only || Hackathon dashboard route | PASS | Local HTTP response contained the workbench title |## External acceptance still outstanding| Check | Status | Reason ||---|---|---|| Live GitHub clone | NOT RUN | Build environment could not resolve/connect to GitHub || Harbor CLI 0.25.x parser | NOT RUN | Harbor is not installed in the build environment || Docker build and oracle run | NOT RUN | Docker is not installed in the build environment || Zod/Vitest container tests | NOT RUN | Requires cloned Zod repository and its container dependencies || JsonCpp compiler/link test | NOT RUN | JsonCpp development headers/library are not installed in the build environment || Physical Android acceptance | NOT CERTIFIED | Requires testing on the user's actual device || Live model API evaluation | NOT RUN | Provider credentials are not configured |The local checks above validate ForgeBench code and generated package structure. They do not prove the external items marked NOT RUN. Use `HARBOR-0.25X-VALIDATION-RUNBOOK.md` to complete those acceptance tests and append the logs to the final submission evidence.

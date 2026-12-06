# Stage 3 v0.5.0 release checklist
## Automated checks already run for this package
- [x] `npm run check`
- [x] `npm test` — 55 passed, 0 failed
- [x] SQLite migration test from legacy `store.json`
- [x] Advanced API: mutation, quality, multi-file, Python and offline model workflow
- [x] Shared API key and rate-limit test
- [x] Live local server health and static dashboard smoke test
- [x] ZIP extracted-package verification
## Manual acceptance still required on the target device/host
- [ ] Extract the ZIP on the Android phone or target host.
- [ ] Run `npm start` and open `http://127.0.0.1:4173` on the same device.
- [ ] Load Mini Shop Cart and run baseline/reference verification.
- [ ] Generate a Modular Commerce multi-file task and run its verification.
- [ ] Run mutation score and inspect the killed/survived mutant list.
- [ ] Run the quality scorecard and inspect incomplete evidence if Docker is unavailable.
- [ ] Run offline mock comparison and confirm it clearly says the mock models were not actually run.
- [ ] Load Python Mini Cart and run its trusted unittest verification.
- [ ] Load Repository Intelligence and export JSON/Markdown.
- [ ] Test the GitHub importer with a small public repository URL.
## Environment-only checks not completed in the build environment
- [ ] Build and inspect `forgebench-runner:local` on a Linux Docker host.
- [ ] Run an untrusted imported baseline/candidate inside that isolated runner.
- [ ] Configure two live model providers and verify real provider requests and sandboxed outputs.
- [ ] Verify persistent disk/database behavior on the selected hosting provider.
Do not mark an unchecked item complete based only on unit tests. In particular, no Docker, live model API, live GitHub clone, or Android  graphical E2E test is claimed by this release report.

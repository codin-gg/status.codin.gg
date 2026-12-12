## Registry Manifest Submission

Please ensure your Pull Request follows the `status.codin.gg` governance checklist:

- [ ] Modifies or adds **1** manifest file at `registry/<hostname>.json` matching the exact public DNS hostname.
- [ ] Targets publicly routable endpoints only (no `localhost`, RFC 1918 private IPs, link-local, or raw IP literals).
- [ ] Includes a valid `url`, concise `description`, and optional `issues` tracker URL + lowercase `tags` (max 6).
- [ ] Passes automated CI checks (`npm run lint`, `npm test`, `npm run validate`, and live `pr-report` probe table).
- [ ] *(Optional)* Target website HTML `<head>` includes `<link rel="status" href="https://status.codin.gg">`.

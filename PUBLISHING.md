# Publication checklist — HOLD, do not execute yet

Navid explicitly directed MIT publication of the public recovery and new reconstruction. Preserve ATTRIBUTION.md and original metadata; continue seeking the original copyright notice. Ensure the private pre-release snapshots are never committed. Verify authenticated GitHub and npm access. The recovered package is not qualified for new deployments. Modern release must pass all required gates; no publication until authorized.

When rights and access are verified, check whether the target already exists, create it only if absent, and push a reviewed recovery branch (not a deployment):

```sh
gh auth status
gh repo view navidalvand/mcp-sdk
# Only if the verified target does not exist:
gh repo create navidalvand/mcp-sdk --public --description 'A production-grade, decorator-first Model Context Protocol SDK for NestJS, enabling type-safe AI tools, resources, prompts and composable MCP servers.'
git remote add origin https://github.com/navidalvand/mcp-sdk.git
git push -u origin recovery-v1
```

The description is the intended product positioning, not a current certification. Publish historical material only after rights and attribution review, and do not imply the old version is safe to deploy. npm: confirm the logged-in user has the actual package publishing role using `npm whoami` and `npm owner ls @petaproc/mcp-sdk`; keep credentials outside build fixtures. Current package remains 1.0.0. Configure trusted publisher in npm package settings for `navidalvand/mcp-sdk`, exact reviewed GitHub-hosted workflow and protected environment; do not activate publish now. With current npm staging support, prefer staging then maintainer 2FA approval. Validate package tarball and provenance; choose a fresh version only after registry recheck and quality review.

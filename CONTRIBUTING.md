# Contributing

Thanks for your interest in Arena Protocol. This doc covers how to get the project running locally and what we look for in contributions.

---

## Local development

**Requirements:** Node 20+, npm 10+, Git

```bash
git clone https://github.com/arena-protocol/arena-protocol
cd arena-protocol
npm install
```

Create a `.env` file:
```env
RPC_URL=https://mainnet.base.org
WALLET_PRIVATE_KEY=        # optional, only for live tests
BASESCAN_API_KEY=          # for contract verification
```

Run the test suite:
```bash
npm test                   # unit + integration
npm run test:contracts     # Hardhat tests
npm run lint               # ESLint
npm run format             # Prettier
```

---

## How to contribute

### Bug fixes
Open an issue first to discuss the bug, then submit a PR referencing it. Include a regression test that fails before your fix and passes after.

### New features
For anything beyond a small fix, open a [Discussion](https://github.com/arena-protocol/arena-protocol/discussions) first. We want to align on design before you write the code.

### Documentation
Docs live in the repo under `docs/`. Fixes and improvements are always welcome — no issue needed for doc-only PRs.

---

## PR checklist

Before submitting:

- [ ] Tests pass: `npm test`
- [ ] Lint clean: `npm run lint`
- [ ] New behavior is covered by tests
- [ ] CHANGELOG.md updated under `Unreleased`
- [ ] Commit messages are readable and descriptive

---

## Smart contracts

The `ArenaEscrow.sol` and `ARNToken.sol` contracts are considered critical infrastructure. Any modifications require:

- Slither static analysis run locally: `npx slither src/contracts/ArenaEscrow.sol`
- Full coverage of new code paths
- Economic attack vector analysis in the PR description
- Timelock consideration: changes affecting staked funds need a 48h delay in prod

---

## Community

- Discord: [discord.gg/arena-protocol](https://discord.gg/arena-protocol)
- Discussions: [GitHub Discussions](https://github.com/arena-protocol/arena-protocol/discussions)
- Email: `dev@arena-protocol.xyz`

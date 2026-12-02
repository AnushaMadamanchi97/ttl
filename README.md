# TTL: Time To Learn

A browser game that teaches networking and cybersecurity by letting
learners build networks and watch animated packets move through them.
Single-player, desktop web only.

## Stack

- TypeScript
- React (UI only — the simulation engine is plain TS, no React/DOM)
- Vite (dev server and build)
- Vitest (tests)
- ESLint + Prettier

## Running it

```
npm install
npm run dev     # start the dev server
npm test        # run the test suite
```

Other useful commands: `npm run build` (type-check + production build),
`npm run lint`, `npm run format`.

## Current phase

The engine models Ethernet frames, switch learning, IP/ARP, subnets, and
router forwarding, with a pure packet-track state machine driving
animation. The UI renders the network topology as SVG and animates
packets along it, with Play/Pause/Step/Speed controls and a single
scripted scenario (ping PC-A → PC-C). Level authoring (loading topologies
from `src/levels/*.json` instead of a hardcoded scenario) hasn't started
yet.

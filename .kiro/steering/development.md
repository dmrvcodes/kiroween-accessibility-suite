# Development workflow

## Spec-driven implementation

Use the relevant files under `.kiro/specs/` before changing application behavior. Work on one unchecked task at a time.

For each task:

1. identify the requirement IDs it satisfies;
2. inspect existing contracts and reuse them when correct;
3. implement the smallest vertical behavior that meets the acceptance criteria;
4. run focused verification;
5. update the task checkbox only after verification passes;
6. record a short implementation note when the result materially differs from the design.

Do not silently reinterpret a requirement. If implementation evidence reveals a conflict, update the requirement and design deliberately before proceeding.

## TypeScript standards

- Keep strict TypeScript enabled.
- Avoid `any`; validate unknown external input before narrowing.
- Prefer discriminated unions for protocol and lifecycle states.
- Use immutable domain values and pure reducers in `packages/core`.
- Keep browser globals out of `packages/core`.
- Do not catch an error without converting, rethrowing or reporting it.
- Make retry and cleanup behavior explicit for WebSocket and media lifecycles.
- Do not log tokens, credentials, raw audio or full transcripts.

## Tests

Write tests where failure would threaten a requirement or make a regression hard to diagnose.

- Unit tests cover document conversion, event reduction and time mapping.
- Property-based tests cover transcript revision ordering, duplicate finals, document round trips and bookmark stability.
- Browser tests cover installation, permissions and one complete flow per application.
- Accessibility checks run on stable extension views.
- Gateway tests cover expired grants, concurrent session limits, oversized frames and disconnect cleanup.

Do not write tests that merely repeat implementation details.

## Recommended Kiro hooks

Create these hooks through the Kiro Agent Hooks panel after dependencies install successfully:

1. **Core save check** — File Save for `packages/core/src/**/*.ts`; run `pnpm --filter @accessibility/core typecheck && pnpm --filter @accessibility/core test`.
2. **Extension save check** — File Save for `apps/{reader,captions}/**/*.{ts,tsx}`; run the relevant workspace typecheck.
3. **Agent stop check** — Agent Stop; ask the agent to map changed behavior to requirement IDs, report unverified criteria and scan changed files for secrets.

Prefer deterministic shell actions for type checks and tests. Use an agent-prompt action for the requirement traceability review.

## Definition of done

A task is complete when its acceptance criteria are implemented, relevant tests pass, errors have user-visible handling, accessibility behavior is checked, and the corresponding spec remains accurate.

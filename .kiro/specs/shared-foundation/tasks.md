# Shared Foundation Tasks

- [ ] 1. Establish workspace quality baseline
  - Add root and package TypeScript project references or an equivalent workspace type-check strategy.
  - Configure Vitest and fake IndexedDB for package tests.
  - Ensure `pnpm typecheck` and `pnpm test` succeed from a clean checkout.
  - _Requirements: SF-2, SF-8_

- [ ] 2. Implement versioned document schemas
  - Add Zod schemas and exported types for documents, blocks and source references.
  - Validate unique block IDs, non-empty normalized text and valid media ranges.
  - Add injected clock and ID generator contracts for creation operations.
  - _Requirements: SF-1, SF-2_

- [ ] 3. Implement bookmarks and preferences
  - Add schemas and domain operations for bookmarks and accessibility preferences.
  - Validate bookmark reference integrity and preference ranges.
  - _Requirements: SF-4, SF-7_

- [ ] 4. Implement deterministic document search
  - Normalize query and document text.
  - Return ordered results with stable block references and bounded excerpts.
  - Add Unicode, empty-query and ordering tests.
  - _Requirements: SF-5_

- [ ] 5. Implement portable transfer bundles
  - Add allowlisted export serialization and full import validation.
  - Support an optional resume target only when it references an included block.
  - Reject unsupported versions, duplicate block IDs, invalid bookmark references and invalid resume targets.
  - Add property-based round-trip tests over generated valid documents.
  - _Requirements: SF-2, SF-4, SF-6, SF-9, SF-10_

- [ ] 6. Implement isolated IndexedDB repositories
  - Create a database factory that requires an application-specific database name.
  - Implement document, bookmark and preference repositories.
  - Commit imports atomically and test rollback on a failed write.
  - Verify Reader and Captions factories cannot observe one another's records.
  - _Requirements: SF-3, SF-6, SF-8_

- [ ] 7. Add shared accessible UI foundations
  - Define typography, spacing, contrast, focus and reduced-motion tokens.
  - Implement the minimum reusable status, error and field components required by both apps.
  - Keep components compatible with 400% zoom and screen-reader status announcements.
  - _Requirements: SF-7_

- [ ] 8. Complete foundation verification
  - Run type checks, unit tests and property-based tests.
  - Map passing checks to every shared-foundation requirement.
  - Record any accepted design deviation below before marking this task complete.
  - _Requirements: SF-1, SF-2, SF-3, SF-4, SF-5, SF-6, SF-7, SF-8, SF-9, SF-10_

## Implementation notes

Add dated notes here when evidence changes the design or task order.

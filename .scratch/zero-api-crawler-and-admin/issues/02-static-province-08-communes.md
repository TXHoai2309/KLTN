# 02: Static Local Province 08 Communes (Replace Runtime AddressKit)

**What to build:** Eliminate the external runtime network dependency on AddressKit (`production.cas.so`) when Administrators search for Tuyên Quang / Hà Giang (province code `08`) communes while creating or editing destinations. Bundle the verified ~23 KB province `08` commune dataset locally inside the application as the default read source (with optional override from an active `ADMIN_UNITS` `Catalog snapshot` once stored in the database) while preserving exact Vietnamese diacritic-insensitive search behavior and address formatting.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Commune lookup for province `08` serves instantaneously from the bundled local snapshot with `0` outbound HTTP requests during normal Admin destination creation and editing.
- [ ] Vietnamese diacritic-insensitive and diacritic-sensitive search matching, commune codes, administrative levels, and formatted destination addresses remain identical to existing behavior.
- [ ] Adapter cleanly supports reading from a fresher `ADMIN_UNITS` snapshot when present while falling back automatically to the bundled static snapshot.
- [ ] All existing AddressKit unit tests continue passing alongside new verification confirming zero network fetches on default search.

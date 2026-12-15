# Contract: officer roles

## `hub/src/policy/labels.ts`

- `roleLine(roleLabel: string, title: string | null): string`
- `ROLE_LABEL` with the key `membership_officer`

## `hub/src/auth/permissions.ts`

- `PERMISSIONS` keys `decide_admission`, `review_history`, `freeze_voter_list`
- `PERMISSIONS` keys `set_policy`, `commit_import`, `run_cessation`

## `hub/src/services/views/admission.ts`

- `RECORDED_BY_TEXT` with the key `membership_officer`
- `recordedByText`, `recordedByRole`

## `hub/db/seed/officers.ts`

- `SEED_OFFICERS` with six entries

## `hub/db/migrations/0004_officer_roles.sql`

- `0004_officer_roles.sql` in the `applied` list of `migrate`

## Names the tests read

- enum value `membership_officer` of `officer_role_t`
- column `title` of table `officer_role`, constraint `officer_role_title_valid`
- constraint `admission_recorded_role_valid`
- `title` and `role_label` on `GET /api/officer/roles` items
- `title` on `roles` of `GET /api/officer/members/:id`
- `POST /api/officer/roles` body field `title`
- `POST /api/dev/sign-in-as`

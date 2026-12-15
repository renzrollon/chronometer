# Contract: coverage gate and voter emails

## `hub/src/app/api/export/voter-emails.csv/route.ts`

- `GET` for `GET /api/export/voter-emails.csv`

## Routes and fields the tests read

- `awaiting_decision` in the answer of `POST /api/officer/payments/:id/confirm`
- `granted` in the answer of `POST /api/officer/applications/:id/decision`
- `coverage.awaiting_decision` in the answer of `GET /api/me`
- `awaiting_decision` in the confirmation email's payload

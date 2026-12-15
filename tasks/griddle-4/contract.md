# Contract: returning member and approve many

## `hub/src/app/api/officer/applications/approve-many/route.ts`

- `POST` for `POST /api/officer/applications/approve-many`

## `hub/src/services/officer/approveMany.ts`

- `APPROVE_MANY_LIMIT`

## `hub/src/ui/applications.ts`

- `APPROVE_MANY_LIMIT`

## `hub/src/ui/join.ts`

- `returning_member` on `JoinForm` and in `applicationBody`

## Fields the tests read

- `returning_member` in `ApplicationBody`
- column `returning_member` of table `application`
- `returning_member` on each item of `GET /api/officer/applications`
- `returning_member` in the review's `declarations`

## Files a test reads as text

- `hub/src/app/join/JoinClient.tsx`
- `hub/src/app/join/page.tsx`

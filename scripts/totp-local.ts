// Prints the current authenticator code for the seeded local staff users (staff@, staff2@ and staff3@storybook.test).
import { LOCAL_STAFF_TOTP_SECRET, totpCode } from '../packages/shared/src/totp';

console.log(totpCode(LOCAL_STAFF_TOTP_SECRET));

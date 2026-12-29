/**
 * zod normally compiles validators with `new Function`, which our Content Security Policy forbids. This is the
 * setting behind `z.config({ jitless: true })`, set by hand so that the first page does not have to download zod.
 * It must run before any schema is made: main.tsx imports it first. csp.spec.ts fails if it ever stops working.
 */
(globalThis as { __zod_globalConfig?: object }).__zod_globalConfig = { jitless: true };
export {};

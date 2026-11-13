import { parseEnv, webEnvSchema } from '@storybook/shared';

export const env = parseEnv(webEnvSchema, import.meta.env);

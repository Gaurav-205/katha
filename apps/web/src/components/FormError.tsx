import { Banner } from '@astryxdesign/core/Banner';

/** Says what went wrong, and is read out by screen readers when it appears. */
export const FormError = ({ message }: { message?: string }) =>
  message ? <Banner status="error" role="alert" title={message} /> : null;

import type { ComponentProps } from 'react';
import { Link } from 'react-router';

/** Astryx links and link buttons take `href`; this sends the ones inside our app through the router. */
export function RouterLink({ href = '', ...rest }: Omit<ComponentProps<'a'>, 'ref'>) {
  return href.startsWith('/') ? <Link to={href} {...rest} /> : <a href={href} {...rest} />;
}

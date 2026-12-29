import type { ReactNode } from 'react';
import '../styles/doorway.css';

/** The screens people arrive through (sign in, welcome, invitation): one drawing, one sentence, one thing to do. */
export function Doorway({
  art,
  focus = '50%',
  title,
  titleId,
  children,
}: {
  art: string;
  /** The part of the drawing, left to right, that must stay visible when it is cropped. */
  focus?: string;
  title: string;
  titleId: string;
  children: ReactNode;
}) {
  return (
    <section className="doorway" aria-labelledby={titleId}>
      <div className="doorway-words">
        <h1 id={titleId}>{title}</h1>
        {children}
      </div>
      <img src={art} alt="" width={1600} height={1200} style={{ objectPosition: focus }} />
    </section>
  );
}

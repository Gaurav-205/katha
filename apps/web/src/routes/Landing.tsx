import { lazy, Suspense } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Link } from 'react-router';
import { SAMPLE_NOTICE, sampleBook } from '../sample/block-c';
import { useNearScreen } from '../lib/near-screen';
import '../styles/landing.css';

// Needs an animation library, so it is fetched only when someone scrolls near it.
const Stack = lazy(() => import('../components/reactbits/Stack'));

const { chapters } = sampleBook;
const first = chapters[0]!;
// Not the kettle on top: it is already on the cover.
const pictures = [...chapters.slice(2), ...chapters.slice(0, 2)].map((c) => c.photos[0]!);

/** What a visitor sees. Everything here ships with the page: no account, no API call. */
export function Landing() {
  return (
    <div className="landing">
      <section className="land-hero" aria-labelledby="home-title">
        <h1 id="home-title">
          <span>Get your friends on one call.</span> <span>Get back a book.</span>
        </h1>
        <div className="land-lede">
          <p>
            We talk to your group, everyone checks their own words, and we print a six-chapter book.
            Each chapter has a button that plays your voice notes.
          </p>
          <div className="row wrap">
            <Button label="Request your book" variant="primary" size="lg" href="/request" />
            <Button label="Read a sample" variant="secondary" size="lg" href="/sample" />
          </div>
        </div>
        <Cover />
      </section>

      <section className="land-truth" aria-labelledby="truth-title">
        <div>
          <h2 id="truth-title">If nobody said it, it is not in the book</h2>
          <p>
            Friends remember things differently. We do not smooth that over or fill the gaps. Every
            line comes from something one of you told us.
          </p>
        </div>
        <figure>
          <dl>
            <div>
              <dt>Arjun told us</dt>
              <dd>“In August 2019, Mee knocked on my hostel door.”</dd>
            </div>
            <div>
              <dt>Meera told us</dt>
              <dd>“I met Arjun in September 2019 when I went to borrow his kettle.”</dd>
            </div>
          </dl>
          <figcaption>So the book says</figcaption>
          <blockquote>{first.passages[0]!.text}</blockquote>
        </figure>
      </section>

      <section className="land-contents" aria-labelledby="contents-title">
        <div>
          <h2 id="contents-title">Six chapters, six red buttons</h2>
          <p>
            Press a number on the cover and hear the people who were there. No app, no account, no
            internet. This is the contents page of our sample.
          </p>
          <Pile />
        </div>
        <ol>
          {chapters.map((c) => (
            <li key={c.button}>
              <Link to={`/sample?chapter=${c.button}`}>
                <span className="book-button">{c.button}</span>
                {c.title}
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <section className="land-how" aria-labelledby="how-title">
        <h2 id="how-title">What you do, and what we do</h2>
        <ol>
          <li>
            <h3>You send one form</h3>
            <p>A title, your friends’ emails and when a call suits you.</p>
          </li>
          <li>
            <h3>We call your group</h3>
            <p>We write back with a time. On the call we ask questions and you all talk.</p>
          </li>
          <li>
            <h3>Everyone checks their own words</h3>
            <p>
              Each person gets back what they said, fixes it, and decides what goes in. They can add
              photos and voice notes from their phone.
            </p>
          </li>
          <li>
            <h3>You approve it, we print it</h3>
            <p>You read every chapter first. Nothing is printed until you say yes.</p>
          </li>
        </ol>
      </section>

      <section className="land-end" aria-labelledby="end-title">
        <h2 id="end-title">Start with a title. It can change.</h2>
        <div>
          <Button label="Request your book" variant="primary" size="lg" href="/request" />
          <p className="muted">For people aged 18 and over.</p>
        </div>
      </section>
    </div>
  );
}

/** The product itself: a cloth cover with the six chapter buttons down its edge. Each opens that chapter of the sample. */
function Cover() {
  return (
    <div className="cover">
      <img src={first.photos[0]!.src} width={1600} height={1200} alt="" fetchPriority="high" />
      <nav aria-label="Chapters of the sample book">
        {chapters.map((c) => (
          <Link
            key={c.button}
            className="book-button"
            to={`/sample?chapter=${c.button}`}
            aria-label={`Chapter ${c.button}: ${c.title}`}
          >
            {c.button}
          </Link>
        ))}
      </nav>
      <p className="cover-title">{sampleBook.title}</p>
      <p className="cover-sub">{sampleBook.subtitle}</p>
    </div>
  );
}

function Pile() {
  const [ref, near] = useNearScreen<HTMLDivElement>();
  return (
    <figure className="pile-wrap">
      <div className="pile" ref={ref}>
        {near && (
          <Suspense fallback={null}>
            <Stack
              label="Pictures from the sample book. Drag one away, or use the arrow keys."
              layout="pile"
              radius={0}
              frame={12}
              frameColor="#fafbf7"
              sendToBackOnClick
              cards={pictures.map((p) => (
                <img key={p.assetId} src={p.src} alt={p.caption} draggable={false} />
              ))}
            />
          </Suspense>
        )}
      </div>
      <figcaption>{SAMPLE_NOTICE}</figcaption>
    </figure>
  );
}

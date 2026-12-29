import './lib/zod-setup';
import { lazy, StrictMode } from 'react';
import { Theme } from '@astryxdesign/core/theme';
import { LinkProvider } from '@astryxdesign/core/Link';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Layout } from './App';
import { RouterLink } from './components/RouterLink';
import { RequireMember } from './lib/session';
import { Home } from './routes/Home';
import { NotFound } from './routes/NotFound';
import { kathaTheme } from './theme/built/katha';
import './styles/index.css';

// Loaded when first opened, so a visitor or contributor does not download the editing screens.
const Invite = lazy(() => import('./routes/Invite').then((m) => ({ default: m.Invite })));
const SignIn = lazy(() => import('./routes/SignIn').then((m) => ({ default: m.SignIn })));
const Welcome = lazy(() => import('./routes/Welcome').then((m) => ({ default: m.Welcome })));
const BookHome = lazy(() => import('./routes/BookHome').then((m) => ({ default: m.BookHome })));
const Chapter = lazy(() => import('./routes/Chapter').then((m) => ({ default: m.Chapter })));
const CreateBook = lazy(() =>
  import('./routes/CreateBook').then((m) => ({ default: m.CreateBook })),
);
const Edition = lazy(() => import('./routes/Edition').then((m) => ({ default: m.Edition })));
const Outline = lazy(() => import('./routes/Outline').then((m) => ({ default: m.Outline })));
const People = lazy(() => import('./routes/People').then((m) => ({ default: m.People })));
const Production = lazy(() =>
  import('./routes/Production').then((m) => ({ default: m.Production })),
);
const Proof = lazy(() => import('./routes/Proof').then((m) => ({ default: m.Proof })));
const Timeline = lazy(() => import('./routes/Timeline').then((m) => ({ default: m.Timeline })));
const CallImport = lazy(() =>
  import('./routes/CallImport').then((m) => ({ default: m.CallImport })),
);
const Calls = lazy(() => import('./routes/Calls').then((m) => ({ default: m.Calls })));
const Request = lazy(() => import('./routes/Request').then((m) => ({ default: m.Request })));
const Sample = lazy(() => import('./routes/Sample').then((m) => ({ default: m.Sample })));
const Verify = lazy(() => import('./routes/Verify').then((m) => ({ default: m.Verify })));
const Memory = lazy(() => import('./routes/Memory').then((m) => ({ default: m.Memory })));
const NewMemory = lazy(() => import('./routes/Memory').then((m) => ({ default: m.NewMemory })));
const Order = lazy(() => import('./routes/Order').then((m) => ({ default: m.Order })));
const MockCheckout = lazy(() =>
  import('./routes/Order').then((m) => ({ default: m.MockCheckout })),
);

const member = (el: React.ReactNode) => <RequireMember>{el}</RequireMember>;

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/sample', element: <Sample /> },
      { path: '/request', element: member(<Request />) },
      { path: '/sign-in', element: <SignIn /> },
      { path: '/welcome', element: <Welcome /> },
      { path: '/verify', element: <Verify /> },
      { path: '/invite', element: <Invite /> },
      { path: '/books/new', element: member(<CreateBook />) },
      { path: '/books/:pid', element: member(<BookHome />) },
      { path: '/books/:pid/people', element: member(<People />) },
      { path: '/books/:pid/timeline', element: member(<Timeline />) },
      { path: '/books/:pid/outline', element: member(<Outline />) },
      { path: '/books/:pid/chapters/:eid', element: member(<Chapter />) },
      { path: '/books/:pid/proof', element: member(<Proof />) },
      { path: '/books/:pid/edition', element: member(<Edition />) },
      { path: '/books/:pid/order', element: member(<Order />) },
      { path: '/mock-checkout/:oid', element: member(<MockCheckout />) },
      { path: '/production', element: member(<Production />) },
      { path: '/production/calls', element: member(<Calls />) },
      { path: '/production/calls/:callId/import', element: member(<CallImport />) },
      { path: '/books/:pid/memories/new', element: member(<NewMemory />) },
      { path: '/books/:pid/memories/:cid', element: member(<Memory />) },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Theme theme={kathaTheme}>
      <LinkProvider component={RouterLink}>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </LinkProvider>
    </Theme>
  </StrictMode>,
);

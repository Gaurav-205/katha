import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Layout } from './App';
import { SessionProvider, RequireMember } from './lib/session';
import { BookHome } from './routes/BookHome';
import { Chapter } from './routes/Chapter';
import { CreateBook } from './routes/CreateBook';
import { Edition } from './routes/Edition';
import { Home } from './routes/Home';
import { Invite } from './routes/Invite';
import { Memory, NewMemory } from './routes/Memory';
import { NotFound } from './routes/NotFound';
import { MockCheckout, Order } from './routes/Order';
import { Outline } from './routes/Outline';
import { People } from './routes/People';
import { Production } from './routes/Production';
import { Proof } from './routes/Proof';
import { SignIn } from './routes/SignIn';
import { Timeline } from './routes/Timeline';
import { Verify } from './routes/Verify';
import { Welcome } from './routes/Welcome';
import { z } from 'zod';
import './styles.css';

// zod normally compiles validators with `new Function`, which our Content Security Policy forbids.
z.config({ jitless: true });

const member = (el: React.ReactNode) => <RequireMember>{el}</RequireMember>;

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Home /> },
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
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>
  </StrictMode>,
);

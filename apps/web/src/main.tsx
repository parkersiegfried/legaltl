import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { ErrorBoundary } from './components/ErrorBoundary';
// Bundled fonts (§13.3): latin subsets only, served with the app; no requests to font CDNs.
import '@fontsource/courier-prime/latin-400.css';
import '@fontsource/courier-prime/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/instrument-sans/latin-400.css';
import '@fontsource/instrument-sans/latin-500.css';
import '@fontsource/instrument-sans/latin-600.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import './index.css';
import { AdminLayout } from './pages/admin/AdminLayout';
import { AdminLogin } from './pages/admin/AdminLogin';
import { AuditDetail } from './pages/admin/AuditDetail';
import { AuditList } from './pages/admin/AuditList';
import { PageEditor } from './pages/admin/PageEditor';
import { PagesList } from './pages/admin/PagesList';
import { MessagesEditor } from './pages/admin/MessagesEditor';
import { TutorialEditor } from './pages/admin/TutorialEditor';
import { Vocabulary } from './pages/admin/Vocabulary';
import { App } from './pages/App';
import { Landing } from './pages/Landing';
import { CrashNotice, NotFound } from './pages/NotFound';
import { Tutorial } from './pages/Tutorial';
import { WikiIndex } from './pages/WikiIndex';
import { WikiPage } from './pages/WikiPage';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root element');
}

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary fallback={(error) => <CrashNotice error={error} />}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/translate" element={<App />} />
          <Route path="/tutorial" element={<Tutorial />} />
          <Route path="/wiki" element={<WikiIndex />} />
          <Route path="/wiki/:slug" element={<WikiPage />} />
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<Navigate to="pages" replace />} />
            <Route path="pages" element={<PagesList />} />
            <Route path="pages/new" element={<PageEditor />} />
            <Route path="pages/:id" element={<PageEditor />} />
            <Route path="vocabulary" element={<Vocabulary />} />
            <Route path="audit" element={<AuditList />} />
            <Route path="audit/:id" element={<AuditDetail />} />
            <Route path="tutorial" element={<TutorialEditor />} />
            <Route path="messages" element={<MessagesEditor />} />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);

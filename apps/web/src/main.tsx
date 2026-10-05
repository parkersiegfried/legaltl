import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import './index.css';
import { AdminLayout } from './pages/admin/AdminLayout';
import { AdminLogin } from './pages/admin/AdminLogin';
import { AuditDetail } from './pages/admin/AuditDetail';
import { AuditList } from './pages/admin/AuditList';
import { PageEditor } from './pages/admin/PageEditor';
import { PagesList } from './pages/admin/PagesList';
import { Vocabulary } from './pages/admin/Vocabulary';
import { App } from './pages/App';
import { WikiIndex } from './pages/WikiIndex';
import { WikiPage } from './pages/WikiPage';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root element');
}

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<App />} />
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
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);

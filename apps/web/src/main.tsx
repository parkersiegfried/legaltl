import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import './index.css';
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
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);

import { useEffect } from 'react';
import { ChatPanel, type ChatPanelProps } from './ChatPanel';
import { DocumentViewer, type DocumentViewerProps } from './DocumentViewer';
import { Sidebar, type SidebarProps } from './Sidebar';
import styles from './TranslatorLayout.module.css';

/** Files dropped outside the drop zones would make the browser open them, unloading the app. */
function preventStrayFileDrops(): () => void {
  const guard = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  };
  window.addEventListener('dragover', guard);
  window.addEventListener('drop', guard);
  return () => {
    window.removeEventListener('dragover', guard);
    window.removeEventListener('drop', guard);
  };
}

export interface TranslatorLayoutProps {
  chat: ChatPanelProps;
  viewer: DocumentViewerProps;
  sidebar: SidebarProps;
}

/**
 * The translator's screen: chat on the left, document viewer in the centre, sidebar on the
 * right. Presentational, so the translator and the tutorial (§12.3) show exactly the same layout.
 */
export function TranslatorLayout({ chat, viewer, sidebar }: TranslatorLayoutProps) {
  useEffect(preventStrayFileDrops, []);
  return (
    <div className={`${styles.layout} ${sidebar.open ? '' : styles.sidebarCollapsed}`}>
      <ChatPanel {...chat} />
      <DocumentViewer {...viewer} />
      <Sidebar {...sidebar} />
    </div>
  );
}

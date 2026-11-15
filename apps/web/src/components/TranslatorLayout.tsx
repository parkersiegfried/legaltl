import { useEffect } from 'react';
import { ChatPanel, type ChatPanelProps } from './ChatPanel';
import { DocumentViewer, type DocumentViewerProps } from './DocumentViewer';
import { FilePickerButton } from './FileDrop';
import { Sidebar, type SidebarProps } from './Sidebar';
import { TopBar } from './TopBar';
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
  /** The top bar's "Open file…" picker (§13.1); disabled in the tutorial. */
  topBar: { onFiles: (files: File[]) => void; filesDisabled?: boolean };
}

/**
 * The translator's screen: the site tabs and file picker on top, the document viewer with the
 * sidebar on its right, and the chat floating in the bottom-left corner (§13). Presentational, so
 * the translator and the tutorial (§12.3) show exactly the same layout.
 */
export function TranslatorLayout({ chat, viewer, sidebar, topBar }: TranslatorLayoutProps) {
  useEffect(preventStrayFileDrops, []);
  return (
    <div className={styles.layout}>
      <h1 className={styles.visuallyHidden}>Legalese Translator</h1>
      <TopBar translator>
        <FilePickerButton
          onFiles={topBar.onFiles}
          label="Open file…"
          disabled={topBar.filesDisabled ?? false}
        />
      </TopBar>
      <div className={`${styles.main} ${sidebar.open ? '' : styles.sidebarCollapsed}`}>
        <DocumentViewer {...viewer} />
        <Sidebar {...sidebar} />
      </div>
      <ChatPanel {...chat} />
    </div>
  );
}

import { useState, type ReactNode } from 'react';
import styles from './FileDrop.module.css';

export const ACCEPT =
  '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface FileDropProps {
  onFiles: (files: File[]) => void;
  className?: string;
  /** The `data-tutorial-area` the tutorial's spotlight finds this element by (§12.3). */
  area?: string;
  children: ReactNode;
}

/** A drop target for document files. Shows an outline while a file is dragged over it. */
export function FileDrop({ onFiles, className = '', area, children }: FileDropProps) {
  const [over, setOver] = useState(false);
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  return (
    <div
      className={`${className} ${styles.drop} ${over ? styles.over : ''}`}
      data-tutorial-area={area}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(false);
        onFiles([...e.dataTransfer.files]);
      }}
    >
      {children}
    </div>
  );
}

/** A button that opens the file picker. */
export function FilePickerButton({
  onFiles,
  label = 'Choose file…',
  disabled = false,
}: {
  onFiles: (files: File[]) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`${styles.picker} ${disabled ? styles.disabled : ''}`}>
      {label}
      <input
        type="file"
        accept={ACCEPT}
        disabled={disabled}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
    </label>
  );
}

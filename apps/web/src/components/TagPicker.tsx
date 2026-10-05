import { formatTagRef, type AdminVocabulary } from '@legaltl/shared';
import styles from './TagPicker.module.css';

export interface TagPickerProps {
  vocabulary: AdminVocabulary;
  /** Selected tags as `dimensionKey:tagKey`. */
  value: string[];
  onChange: (value: string[]) => void;
  /** Accessible name for the group, e.g. "Page tags". */
  label: string;
}

/** Checkboxes for every tag in the vocabulary, grouped by dimension. */
export function TagPicker({ vocabulary, value, onChange, label }: TagPickerProps) {
  const selected = new Set(value);
  const toggle = (ref: string) => {
    const next = new Set(selected);
    if (next.has(ref)) next.delete(ref);
    else next.add(ref);
    onChange([...next].sort());
  };
  return (
    <fieldset className={styles.picker} aria-label={label}>
      {vocabulary.dimensions.length === 0 && (
        <p className={styles.empty}>No tags yet. Add some under Vocabulary.</p>
      )}
      {vocabulary.dimensions.map((dimension) => (
        <div key={dimension.id} className={styles.dimension}>
          <span className={styles.dimensionLabel}>{dimension.label}</span>
          {dimension.tags.length === 0 && <span className={styles.empty}>(no tags)</span>}
          {dimension.tags.map((tag) => {
            const ref = formatTagRef(dimension.key, tag.key);
            return (
              <label key={tag.id} className={styles.tag} title={tag.description || ref}>
                <input type="checkbox" checked={selected.has(ref)} onChange={() => toggle(ref)} />
                {tag.label}
              </label>
            );
          })}
        </div>
      ))}
      {value
        .filter(
          (ref) =>
            !vocabulary.dimensions.some((d) =>
              d.tags.some((t) => formatTagRef(d.key, t.key) === ref),
            ),
        )
        .map((ref) => (
          <label
            key={ref}
            className={`${styles.tag} ${styles.missing}`}
            title="Not in the vocabulary"
          >
            <input type="checkbox" checked onChange={() => toggle(ref)} />
            {ref} (missing)
          </label>
        ))}
    </fieldset>
  );
}

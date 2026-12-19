import { useState } from 'react';
import { QUALITY_OPTIONS, type QualityLevel } from './quality';
import { useQuality } from './QualityProvider';

type Saved = 'idle' | 'saving' | 'saved' | 'device_only' | 'failed';

/** Lets a student change image and data quality at any time. Applies at once; saved to the account. */
export function QualityPicker() {
  const { level, setQuality } = useQuality();
  const [saved, setSaved] = useState<Saved>('idle');

  async function choose(next: QualityLevel) {
    if (next === level) return;
    setSaved('saving');
    setSaved(await setQuality(next));
  }

  return (
    <section className="account-card" aria-labelledby="quality-title">
      <h3 id="quality-title">Image and data quality</h3>
      <p>Pick what suits your phone and data. Change it whenever you like.</p>
      <div className="radio-list" role="radiogroup" aria-labelledby="quality-title">
        {QUALITY_OPTIONS.map(({ value, label, description }) => (
          <label className="radio-option radio-option-copy" key={value}>
            <input
              type="radio"
              name="quality-level"
              value={value}
              checked={level === value}
              onChange={() => void choose(value)}
            />
            <span>
              <strong>{label}</strong>
              <small>{description}</small>
            </span>
          </label>
        ))}
      </div>
      <p className="hint" role="status" aria-live="polite">
        {saved === 'saving' && 'Saving…'}
        {saved === 'saved' && 'Saved. This applies on all your devices.'}
        {saved === 'device_only' &&
          'Applied on this device. This setting is not synced across devices.'}
        {saved === 'failed' &&
          'Applied on this device, but we could not save it to your account. Try again when you are online.'}
      </p>
    </section>
  );
}

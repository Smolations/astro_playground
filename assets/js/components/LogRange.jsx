import React from 'react';

// A range input on a log scale: the input holds log10(value), so equal travel
// multiplies the value by the same factor. The time scale needs it (#4): it
// spans 0.1× to 10,000×, so a linear slider would cram everything below 100×
// into its first pixel. Values snap to two significant figures (1.2, 15, 3,500).
// `data-scale="log"` lets the render driver's `slider` step take a plain value.

// Two significant figures: 1234 -> 1200, 0.153 -> 0.15.
export const snap = (v) => Number(v.toPrecision(2));

// For display: 0.15, 1, 3.5, 120, 3,500.
export const formatLog = (v) => snap(v).toLocaleString('en-US', { maximumFractionDigits: 2 });

export default function LogRange({ id, min, max, value, onChange }) {
  const handle = (e) => {
    const v = snap(10 ** parseFloat(e.target.value));
    onChange(Math.min(max, Math.max(min, v)));
  };
  return (
    <input
      id={id}
      type="range"
      data-scale="log"
      min={Math.log10(min)}
      max={Math.log10(max)}
      step="0.001"
      value={Math.log10(value)}
      onChange={handle}
    />
  );
}

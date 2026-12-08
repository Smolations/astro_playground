import React from 'react';
import { Button } from 'semantic-ui-react';

import * as prefs from '../lib/preferences';
import LogRange, { formatLog } from './LogRange';

// One setting in the Settings dialog, drawn from its schema entry
// (priv/preferences.defaults.json): a slider for a number (on a log scale when
// the entry says `"scale": "log"`), a dropdown for a
// choice, a checkbox for a boolean. Changes apply at once through the
// preferences store. The input's id is `pref_<name>`.

const decimals = (step) => (String(step).split('.')[1] || '').length;

function ResetButton({ name, spec, value }) {
  return (
    <Button
      basic
      compact
      size="mini"
      icon="undo"
      title={`Default: ${spec.default}`}
      disabled={value === spec.default}
      onClick={() => prefs.set(name, spec.default)}
    />
  );
}

function Input({ id, name, spec, value }) {
  if (spec.type === 'choice') {
    return (
      <select id={id} value={value} onChange={(e) => prefs.set(name, e.target.value)}>
        {spec.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  if (spec.scale === 'log') {
    return (
      <>
        <LogRange id={id} min={spec.min} max={spec.max} value={value} onChange={(v) => prefs.set(name, v)} />
        <span className="setting_value">{formatLog(value)}</span>
      </>
    );
  }
  return (
    <>
      <input
        id={id}
        type="range"
        min={spec.min}
        max={spec.max}
        step={spec.step}
        value={value}
        onChange={(e) => prefs.set(name, e.target.value)}
      />
      <span className="setting_value">{Number(value).toFixed(decimals(spec.step))}</span>
    </>
  );
}

export default function SettingsField({ name, spec }) {
  const value = prefs.get(name);
  const id = `pref_${name}`;

  if (spec.type === 'boolean') {
    return (
      <div className="settings_field">
        <div className="setting_row">
          <label htmlFor={id}>{spec.label}</label>
          <input id={id} type="checkbox" checked={!!value} onChange={(e) => prefs.set(name, e.target.checked)} />
          <span className="setting_fill" />
          <ResetButton name={name} spec={spec} value={value} />
        </div>
        {spec.help && <div className="setting_help">{spec.help}</div>}
      </div>
    );
  }

  return (
    <div className="settings_field">
      <div className="setting_row">
        <label htmlFor={id}>{spec.label}</label>
        <Input id={id} name={name} spec={spec} value={value} />
        <ResetButton name={name} spec={spec} value={value} />
      </div>
      {spec.help && <div className="setting_help">{spec.help}</div>}
    </div>
  );
}

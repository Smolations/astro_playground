import React from 'react';
import { Button, Header, Icon, Message, Modal } from 'semantic-ui-react';

import * as prefs from '../lib/preferences';
import SettingsField from './SettingsField';

// Settings (#30): every user preference in one place. The form is generated
// from the schema in priv/preferences.defaults.json, so a new setting needs no
// UI work here. Changes apply live and save in the background; Reset, Export
// and Import cover the whole set.

function groups(schema) {
  const out = new Map();
  Object.entries(schema).forEach(([key, spec]) => {
    const g = spec.group || 'General';
    if (!out.has(g)) out.set(g, []);
    out.get(g).push([key, spec]);
  });
  return [...out.entries()];
}

function download(text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'astro-playground-settings.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function describe(err) {
  if (err.errors) {
    return Object.entries(err.errors)
      .map(([k, msgs]) => `${k} ${[].concat(msgs).join(', ')}`)
      .join('; ');
  }
  return err.message || String(err);
}

export default function SettingsDialog() {
  const [open, setOpen] = React.useState(false);
  const [status, setStatus] = React.useState(null); // { ok, text }
  const [, force] = React.useReducer((x) => x + 1, 0);
  const fileInput = React.useRef(null);

  React.useEffect(() => prefs.subscribe(force), []);

  const run = async (fn, okText) => {
    try {
      await fn();
      setStatus({ ok: true, text: okText });
    } catch (e) {
      setStatus({ ok: false, text: describe(e) });
    }
  };

  const onImport = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) await run(async () => prefs.importJson(await file.text()), `Imported ${file.name}.`);
  };

  return (
    <>
      <Button
        id="settings_button"
        className="settings_button"
        icon="setting"
        title="Settings"
        onClick={() => {
          setStatus(null);
          setOpen(true);
        }}
      />
      <Modal
        id="settings_dialog"
        size="small"
        open={open}
        onClose={() => {
          prefs.flush();
          setOpen(false);
        }}
      >
        <Modal.Header>
          <Icon name="setting" /> Settings
        </Modal.Header>
        <Modal.Content scrolling className="settings">
          {groups(prefs.getSchema()).map(([group, items]) => (
            <section key={group}>
              <Header as="h4" dividing>
                {group}
              </Header>
              {items.map(([key, spec]) => (
                <SettingsField key={key} name={key} spec={spec} />
              ))}
            </section>
          ))}
          <p className="settings_note">Changes apply immediately and are saved automatically.</p>
          {status && (
            <Message id="settings_status" size="small" positive={status.ok} negative={!status.ok}>
              {status.text}
            </Message>
          )}
        </Modal.Content>
        <Modal.Actions>
          <Button id="settings_reset" basic floated="left" onClick={() => run(prefs.reset, 'Reset to defaults.')}>
            Reset to defaults
          </Button>
          <Button id="settings_export" basic icon="download" content="Export" onClick={() => download(prefs.exportJson())} />
          <Button id="settings_import" basic icon="upload" content="Import" onClick={() => fileInput.current.click()} />
          <input id="settings_import_file" ref={fileInput} type="file" accept="application/json,.json" hidden onChange={onImport} />
          <Button
            id="settings_close"
            primary
            content="Close"
            onClick={() => {
              prefs.flush();
              setOpen(false);
            }}
          />
        </Modal.Actions>
      </Modal>
    </>
  );
}

// @vitest-environment jsdom
// Gemeinsame Formularhülle: Verhalten nach Erfolg (`reset`/`keep`), bei Abbruch
// der Verbindung, bei redirect() der Action und bei Rückfragen. Die Fälle, in
// denen React Felder nach der Antwort selbst zurücksetzt, prüfen ein zweites
// Absenden, weil erst dort falsche Werte gespeichert würden.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { redirect } from 'next/navigation';
import { Component, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseFiles, filesIn, sentFiles } from '@/__tests__/file-input';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import type { ActionResult } from '@/server/actions/types';
import {
  ActionFormError,
  useActionForm,
  type ActionFormOptions,
  type FormAction,
} from '../action-form';

type Action = FormAction<ActionResult>;

function Form({
  action,
  options,
  children,
}: {
  action: Action;
  options?: ActionFormOptions<ActionResult>;
  children: ReactNode;
}) {
  const { state, pending, formProps } = useActionForm(action, options);
  return (
    <form {...formProps} aria-label="Formular">
      {children}
      <ActionFormError state={state} errorDisplay="inline" />
      <button type="submit">{pending ? 'Speichert…' : 'Speichern'}</button>
    </form>
  );
}

const form = () => screen.getByRole<HTMLFormElement>('form', { name: 'Formular' });
const save = () => act(async () => void fireEvent.submit(form()));
const field = <T extends HTMLElement = HTMLInputElement>(label: string) =>
  screen.getByLabelText<T>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('nach Erfolg mit `keep`', () => {
  function Stammdaten({
    action,
    data,
  }: {
    action: Action;
    data: { kind: string; name: string; aktiv?: boolean };
  }) {
    return (
      <Form action={action} options={{ afterSuccess: 'keep' }}>
        <label>
          Rechtsform
          <select name="kind" defaultValue={data.kind}>
            <option value="NATPERS">Person</option>
            <option value="JURPERS">Gesellschaft</option>
          </select>
        </label>
        <label>
          Name
          <input name="name" defaultValue={data.name} />
        </label>
        <label>
          Vertraulich
          <input name="vertraulich" type="checkbox" />
        </label>
        <label>
          Aktiv
          <input name="aktiv" type="checkbox" defaultChecked={data.aktiv} />
        </label>
        <label>
          Kennwort
          <input name="password" type="password" />
        </label>
      </Form>
    );
  }

  it('bleiben gespeicherte Werte stehen und gehen beim nächsten Speichern erneut mit', async () => {
    const action = vi.fn<Action>().mockResolvedValue({ ok: true });
    render(<Stammdaten action={action} data={{ kind: 'NATPERS', name: 'Alt' }} />);
    type('Rechtsform', 'JURPERS');
    type('Name', 'Neu');
    fireEvent.click(field('Vertraulich'));
    type('Kennwort', 'nur-einmal');
    await save();
    await save();
    expect(action.mock.calls.map(([, data]) => Object.fromEntries(data))).toEqual([
      { kind: 'JURPERS', name: 'Neu', vertraulich: 'on', password: 'nur-einmal' },
      { kind: 'JURPERS', name: 'Neu', vertraulich: 'on', password: '' },
    ]);
  });

  it('gilt die vom Server bereinigte Fassung, auch wenn sie erst danach eintrifft', async () => {
    const action = vi.fn<Action>().mockResolvedValue({ ok: true });
    const view = render(<Stammdaten action={action} data={{ kind: 'NATPERS', name: 'Alt' }} />);
    type('Name', '  Neu ');
    await save();
    view.rerender(<Stammdaten action={action} data={{ kind: 'NATPERS', name: 'Neu' }} />);
    expect(field('Name').value).toBe('Neu');
  });

  it('überstehen gespeicherte Werte ein Neurendern, bevor der Server neue liefert', async () => {
    const action = vi.fn<Action>().mockResolvedValue({ ok: true });
    const alt = { kind: 'NATPERS', name: 'Alt', aktiv: true };
    const view = render(<Stammdaten action={action} data={alt} />);
    type('Rechtsform', 'JURPERS');
    type('Name', 'Neu');
    fireEvent.click(field('Aktiv'));
    await save();
    view.rerender(<Stammdaten action={action} data={{ ...alt }} />);
    expect([field('Name').value, field('Aktiv').checked]).toEqual(['Neu', false]);
    await save();
    expect(Object.fromEntries(action.mock.calls[1]![1])).toEqual({
      kind: 'JURPERS',
      name: 'Neu',
      password: '',
    });
  });

  it('zeigen spätere Serverstände nur Felder, die niemand mehr geändert hat', async () => {
    const action = vi.fn<Action>().mockResolvedValue({ ok: true });
    const view = render(
      <Stammdaten action={action} data={{ kind: 'NATPERS', name: 'Alt', aktiv: true }} />,
    );
    fireEvent.click(field('Aktiv'));
    type('Name', 'Neu');
    await save();
    type('Name', 'Neu und weiter');
    view.rerender(
      <Stammdaten action={action} data={{ kind: 'NATPERS', name: 'Neu', aktiv: false }} />,
    );
    expect([field('Name').value, field('Aktiv').checked]).toEqual(['Neu und weiter', false]);
    view.rerender(
      <Stammdaten action={action} data={{ kind: 'NATPERS', name: 'Fremd', aktiv: true }} />,
    );
    expect([field('Name').value, field('Aktiv').checked]).toEqual(['Neu und weiter', true]);
  });

  it('bleiben erst während der Übermittlung eingeblendete Felder unverändert', async () => {
    const answer = deferred<ActionResult>();
    function Nachgeladen() {
      const [mehr, setMehr] = useState(false);
      const [art, setArt] = useState('B');
      return (
        <Form action={() => answer.promise} options={{ afterSuccess: 'keep' }}>
          <button type="button" onClick={() => setMehr(true)}>
            Mehr
          </button>
          {mehr ? (
            <>
              <label>
                Art
                <select value={art} onChange={(event) => setArt(event.target.value)}>
                  <option>A</option>
                  <option>B</option>
                </select>
              </label>
              <label>
                Zusatz
                <input />
              </label>
            </>
          ) : null}
        </Form>
      );
    }
    render(<Nachgeladen />);
    await save();
    fireEvent.click(screen.getByText('Mehr'));
    type('Zusatz', 'getippt');
    await act(async () => answer.resolve({ ok: true }));
    expect([field('Art').value, field('Zusatz').value]).toEqual(['B', 'getippt']);
  });

  it('behält ein während der Übermittlung geändertes Feld die neue Eingabe', async () => {
    const answer = deferred<ActionResult>();
    render(<Stammdaten action={() => answer.promise} data={{ kind: 'NATPERS', name: 'Alt' }} />);
    type('Name', 'Erste Fassung');
    await save();
    type('Name', 'Zweite Fassung');
    await act(async () => answer.resolve({ ok: true }));
    expect(field('Name').value).toBe('Zweite Fassung');
  });
});

it('leert nach Erfolg Dateien und Kennwörter, mit `keepFiles` nur die Kennwörter', async () => {
  const results = [{ ok: true, partial: true }, { ok: true }];
  const sent: string[][] = [];
  render(
    <Form
      action={async (_previous, data) => {
        sent.push(sentFiles(data, 'datei'));
        return results[sent.length - 1]!;
      }}
      options={{ afterSuccess: 'keep', keepFiles: (result) => 'partial' in result }}
    >
      <label>
        Datei
        <input type="file" name="datei" />
      </label>
      <label>
        Kennwort
        <input type="password" name="kennwort" />
      </label>
    </Form>,
  );
  chooseFiles(field('Datei'), [new File(['a'], 'a.csv')]);
  type('Kennwort', 'eins');
  await save();
  expect(filesIn(field('Datei'))).toEqual(['a.csv']);
  expect(field('Kennwort').value).toBe('');

  await save();
  expect(sent).toEqual([['a.csv'], ['a.csv']]);
  expect(filesIn(field('Datei'))).toEqual([]);
});

it('wirkt auch, wenn das Formular nur `onSubmit` übernimmt', async () => {
  const action = vi.fn<Action>().mockResolvedValue({ ok: true });
  function OhneRef() {
    const { formProps } = useActionForm(action);
    return (
      <form onSubmit={formProps.onSubmit} aria-label="Formular">
        <input name="text" aria-label="Text" />
      </form>
    );
  }
  render(<OhneRef />);
  type('Text', 'einmalig');
  await save();
  expect(field('Text').value).toBe('');
});

it('nach `reset` zeigen kontrollierte Felder weiter ihren Zustand', async () => {
  const action = vi.fn<Action>().mockResolvedValue({ ok: true });
  function Kontrolliert() {
    const [art, setArt] = useState('A');
    const [echtfall, setEchtfall] = useState(false);
    const { formProps } = useActionForm(action);
    return (
      <form {...formProps} aria-label="Formular">
        <label>
          Art
          <select name="art" value={art} onChange={(event) => setArt(event.target.value)}>
            <option>A</option>
            <option>B</option>
          </select>
        </label>
        <label>
          Echtfall
          <input
            name="echtfall"
            type="checkbox"
            checked={echtfall}
            onChange={(event) => setEchtfall(event.target.checked)}
          />
        </label>
        <label>
          Notiz
          <input name="notiz" />
        </label>
      </form>
    );
  }
  render(<Kontrolliert />);
  type('Art', 'B');
  fireEvent.click(field('Echtfall'));
  type('Notiz', 'einmalig');
  await save();
  expect([field('Art').value, field('Echtfall').checked, field('Notiz').value]).toEqual([
    'B',
    true,
    '',
  ]);
});

describe('ohne Antwort des Servers', () => {
  class Fehlergrenze extends Component<{ children: ReactNode }, { error: unknown }> {
    override state = { error: null as unknown };
    static getDerivedStateFromError(error: unknown) {
      return { error };
    }
    override render() {
      return this.state.error ? <p>Fehlerseite</p> : this.props.children;
    }
  }

  function renderWith(action: Action, onSuccess?: () => void) {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <Fehlergrenze>
        <Form action={action} options={{ onSuccess }}>
          <label>
            Text
            <textarea name="text" />
          </label>
        </Form>
      </Fehlergrenze>,
    );
    type('Text', 'Lange Eingabe');
  }

  it('steht eine Meldung im Formular, die Eingabe bleibt und ein neuer Versuch ist möglich', async () => {
    const action = vi
      .fn<Action>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ ok: true });
    const onSuccess = vi.fn();
    renderWith(action, onSuccess);
    await save();
    expect(screen.getByRole('alert').textContent).toBe(ACTION_UNCONFIRMED);
    expect(field('Text').value).toBe('Lange Eingabe');
    expect(onSuccess).not.toHaveBeenCalled();
    await save();
    expect(action.mock.calls[1]![1].get('text')).toBe('Lange Eingabe');
    expect(onSuccess).toHaveBeenCalledOnce();
  });

  it('reicht redirect() der Action weiter, statt es als Fehler anzuzeigen', async () => {
    renderWith(async () => redirect('/staff/clients'));
    await save();
    // Im Browser übernimmt die Weiterleitungsgrenze von Next diesen Fehler.
    expect(screen.getByText('Fehlerseite')).toBeTruthy();
    expect(screen.queryByText(ACTION_UNCONFIRMED)).toBeNull();
  });
});

it('ignoriert das Absenden eines Formulars in einem Portal', async () => {
  const outer = vi.fn<Action>().mockResolvedValue({ ok: true });
  const inner = vi.fn<Action>().mockResolvedValue({ ok: true });
  function Inner() {
    const { formProps } = useActionForm(inner);
    return createPortal(<form {...formProps} aria-label="Dialog" />, document.body);
  }
  render(
    <Form action={outer}>
      <Inner />
    </Form>,
  );
  await act(async () => void fireEvent.submit(screen.getByRole('form', { name: 'Dialog' })));
  expect(inner).toHaveBeenCalledOnce();
  expect(outer).not.toHaveBeenCalled();
});

describe('Rückfrage vor dem Senden', () => {
  it('sendet genau einmal den Stand des Klicks', async () => {
    const action = vi.fn<Action>().mockResolvedValue({ ok: true });
    const answer = deferred<boolean>();
    const beforeSubmit = vi.fn(() => answer.promise);
    render(
      <Form action={action} options={{ beforeSubmit }}>
        <label>
          Text
          <input name="text" />
        </label>
      </Form>,
    );
    type('Text', 'beim Klick');
    await save();
    await save();
    type('Text', 'später');
    await act(async () => answer.resolve(true));
    expect(beforeSubmit).toHaveBeenCalledOnce();
    expect(action.mock.calls.map(([, data]) => data.get('text'))).toEqual(['beim Klick']);
  });

  it('sendet nach „Abbrechen“ nichts und erlaubt einen neuen Versuch', async () => {
    const action = vi.fn<Action>().mockResolvedValue({ ok: true });
    const beforeSubmit = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(
      <Form action={action} options={{ beforeSubmit }}>
        <input name="text" aria-label="Text" />
      </Form>,
    );
    await save();
    expect(action).not.toHaveBeenCalled();
    await save();
    expect(action).toHaveBeenCalledOnce();
  });
});

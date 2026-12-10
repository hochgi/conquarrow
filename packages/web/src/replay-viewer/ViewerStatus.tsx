/**
 * P119 — the screens that are not a board: loading, an error with its actions,
 * and the local picker. Stateless.
 */

import type { ReactElement } from 'react';
import type { ViewerMsg } from './machine';
import { firstFile, type PickedFile } from './sources';
import type { ErrorAction } from './view-model';

export const PICKER_COPY = {
  title: 'Watch a replay',
  choose: 'Open a log file…',
  lastMatch: 'Review last match',
  lobby: 'Back to lobby',
  hint: 'Pick a log saved with Download log, from this device. It stays on this device.',
} as const;

type ButtonAction = Exclude<ErrorAction, 'chooseFile'>;

const ACTION_LABELS: Readonly<Record<ButtonAction, string>> = {
  signIn: 'Sign in',
  retry: 'Retry',
  lobby: PICKER_COPY.lobby,
};

const ACTION_MSGS: Readonly<Record<ButtonAction, ViewerMsg>> = {
  signIn: { type: 'signIn' },
  retry: { type: 'retry' },
  lobby: { type: 'leave' },
};

export interface FilePickProps {
  readonly label: string;
  readonly onOpenFile: (file: PickedFile) => void;
}

/** A file input dressed as a button. */
export const FilePick = ({ label, onOpenFile }: FilePickProps): ReactElement => (
  <label className="replay-file">
    {label}
    <input
      type="file"
      accept=".json,application/json"
      onChange={(event) => {
        const file = firstFile(event.currentTarget.files);
        if (file !== undefined) onOpenFile(file);
      }}
    />
  </label>
);

export const ViewerLoading = ({ text }: { readonly text: string }): ReactElement => (
  <p className="replay-status" role="status">
    {text}
  </p>
);

export interface ViewerErrorProps {
  readonly text: string;
  readonly actions: readonly ErrorAction[];
  readonly dispatch: (msg: ViewerMsg) => void;
  readonly onOpenFile: (file: PickedFile) => void;
}

export const ViewerError = ({ text, actions, dispatch, onOpenFile }: ViewerErrorProps): ReactElement => (
  <div className="replay-status replay-error" role="alert">
    <p>{text}</p>
    <div className="replay-actions">
      {actions.map((action) =>
        action === 'chooseFile' ? (
          <FilePick key={action} label="Choose another file" onOpenFile={onOpenFile} />
        ) : (
          <button
            key={action}
            type="button"
            onClick={() => {
              dispatch(ACTION_MSGS[action]);
            }}
          >
            {ACTION_LABELS[action]}
          </button>
        ),
      )}
    </div>
  </div>
);

export interface ViewerPickerProps {
  readonly hasLastMatch: boolean;
  readonly onOpenFile: (file: PickedFile) => void;
  readonly onLastMatch: () => void;
  readonly onLeave: () => void;
}

export const ViewerPicker = ({ hasLastMatch, onOpenFile, onLastMatch, onLeave }: ViewerPickerProps): ReactElement => (
  <div className="replay-status replay-picker">
    <h2>{PICKER_COPY.title}</h2>
    <p>{PICKER_COPY.hint}</p>
    <div className="replay-actions">
      <FilePick label={PICKER_COPY.choose} onOpenFile={onOpenFile} />
      {hasLastMatch ? (
        <button type="button" onClick={onLastMatch}>
          {PICKER_COPY.lastMatch}
        </button>
      ) : null}
      <button type="button" onClick={onLeave}>
        {PICKER_COPY.lobby}
      </button>
    </div>
  </div>
);

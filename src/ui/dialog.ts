// Dialogs live outside the lit root, so writing their text directly is allowed.

let current: HTMLDialogElement | null = null;

/** A dialog with `body` above its buttons; Escape and Cancel close it unconfirmed. */
function open(body: (dialog: HTMLDialogElement) => void, confirmLabel: string, cancel: boolean): Promise<boolean> {
  if (current) { current.close('cancel'); current.remove(); }
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog';
  dialog.dataset.dialog = '';
  body(dialog);
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  actions.innerHTML = '<button type="button" data-dialog-cancel>Cancel</button><button type="button" class="primary" data-dialog-confirm></button>';
  dialog.append(actions);
  const confirm = actions.querySelector<HTMLElement>('[data-dialog-confirm]')!;
  confirm.textContent = confirmLabel;
  confirm.addEventListener('click', () => dialog.close('ok'));
  const cancelButton = actions.querySelector<HTMLElement>('[data-dialog-cancel]')!;
  cancelButton.hidden = !cancel;
  cancelButton.addEventListener('click', () => dialog.close('cancel'));
  document.body.append(dialog);
  current = dialog;
  return new Promise((resolve) => {
    // A queued close event belongs to this request even if another dialog has opened.
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'ok');
      dialog.remove();
      if (current === dialog) current = null;
    }, { once: true });
    dialog.showModal();
    confirm.focus();
  });
}

const paragraph = (text: string, attr: string) => { const p = document.createElement('p'); p.setAttribute(attr, ''); p.textContent = text; return p; };
const message = (text: string) => (dialog: HTMLDialogElement) => dialog.append(paragraph(text, 'data-dialog-message'));

export const confirmDialog = (text: string, confirmLabel = 'OK') => open(message(text), confirmLabel, true);
export const notice = (text: string) => open(message(text), 'OK', false).then(() => undefined);

/** What a change will do, asked before it is made. */
export interface ChangeList { title: string; intro: readonly string[]; items: readonly string[]; note: string | null }
export function confirmChanges(changes: ChangeList, confirmLabel = 'Apply'): Promise<boolean> {
  return open((dialog) => {
    dialog.classList.add('dialog-changes');
    const title = document.createElement('h2');
    title.id = 'dialog-title';
    title.dataset.dialogTitle = '';
    title.textContent = changes.title;
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.append(title, ...changes.intro.map((text) => paragraph(text, 'data-dialog-intro')));
    if (changes.items.length) {
      const list = document.createElement('ul');
      list.dataset.dialogItems = '';
      for (const text of changes.items) { const li = document.createElement('li'); li.textContent = text; list.append(li); }
      dialog.append(list);
    }
    if (changes.note) dialog.append(paragraph(changes.note, 'data-dialog-note'));
  }, confirmLabel, true);
}

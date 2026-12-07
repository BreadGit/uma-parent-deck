// Dialogs live outside the lit root, so writing their text directly is allowed.

let current: HTMLDialogElement | null = null;
let ids = 0;

/**
 * A dialog with what `body` returns above its buttons; Escape and Cancel close it unconfirmed. `body` returns the element
 * that names the dialog.
 */
function open(body: (dialog: HTMLDialogElement) => HTMLElement, confirmLabel: string, cancel: boolean): Promise<boolean> {
  if (current) { current.close('cancel'); current.remove(); }
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog';
  dialog.dataset.dialog = '';
  const name = body(dialog);
  name.id ||= `dialog-name-${++ids}`;
  dialog.setAttribute('aria-labelledby', name.id);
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
    confirm.focus({ preventScroll: true });
    // Opening focuses the first control, which can scroll a long dialog past its title.
    dialog.scrollTop = 0;
  });
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string, attr: string) => { const el = document.createElement(tag); el.setAttribute(attr, ''); el.textContent = text; return el; };
const list = (items: readonly string[], attr: string) => {
  const ul = document.createElement('ul');
  ul.setAttribute(attr, '');
  ul.append(...items.map((text) => element('li', text, 'data-dialog-item')));
  return ul;
};
const message = (text: string) => (dialog: HTMLDialogElement) => { const p = element('p', text, 'data-dialog-message'); dialog.append(p); return p; };

export const confirmDialog = (text: string, confirmLabel = 'OK') => open(message(text), confirmLabel, true);
export const notice = (text: string) => open(message(text), 'OK', false).then(() => undefined);

/** What a change will do, asked before it is made; `more` is a line summing further items, which a toggle lists. */
export interface ChangeList { title: string; intro: readonly string[]; items: readonly string[]; more: { line: string; items: readonly string[] } | null; note: string | null }
export function confirmChanges(changes: ChangeList, confirmLabel = 'Apply'): Promise<boolean> {
  return open((dialog) => {
    dialog.classList.add('dialog-changes');
    const title = element('h2', changes.title, 'data-dialog-title');
    dialog.append(title, ...changes.intro.map((text) => element('p', text, 'data-dialog-intro')));
    if (changes.items.length || changes.more) {
      const items = list(changes.items, 'data-dialog-items');
      if (changes.more) {
        const li = element('li', changes.more.line, 'data-dialog-more');
        const toggle = element('button', 'Show all', 'data-dialog-show-all');
        const all = list(changes.more.items, 'data-dialog-all');
        all.id = `dialog-all-${++ids}`;
        all.hidden = true;
        Object.assign(toggle, { type: 'button', className: 'small dialog-toggle' });
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-controls', all.id);
        toggle.addEventListener('click', () => {
          all.hidden = !all.hidden;
          toggle.setAttribute('aria-expanded', String(!all.hidden));
          toggle.textContent = all.hidden ? 'Show all' : 'Show fewer';
        });
        li.append(' ', toggle, all);
        items.append(li);
      }
      dialog.append(items);
    }
    if (changes.note) dialog.append(element('p', changes.note, 'data-dialog-note'));
    return title;
  }, confirmLabel, true);
}

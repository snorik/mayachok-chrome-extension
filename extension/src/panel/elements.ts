function element<K extends keyof HTMLElementTagNameMap>(selector: string, tag: K): HTMLElementTagNameMap[K] {
  const node = document.querySelector<HTMLElementTagNameMap[K]>(selector);
  if (!node || node.localName !== tag) throw new Error(`Не найден элемент панели ${selector} (${tag})`);
  return node;
}

export const ui = {
  announcer: element('#announcer', 'p'),
  chat: element('#chat', 'section'),
  chatStatus: element('#chat-status', 'span'),
  clearChat: element('#clear-chat', 'button'),
  clearModel: element('#clear-model', 'button'),
  close: element('#close', 'button'),
  detail: element('#detail', 'p'),
  form: element('#form', 'form'),
  send: element('#form button', 'button'),
  historyWarning: element('#history-warning', 'p'),
  intro: element('#intro', 'div'),
  load: element('#load', 'button'),
  messageList: element('#message-list', 'div'),
  messages: element('#messages', 'div'),
  outside: element('#outside', 'section'),
  pending: element('#pending', 'div'),
  progress: element('#progress', 'progress'),
  question: element('#question', 'textarea'),
  settingsOpen: element('#settings-open', 'button'),
  settingsStatus: element('#settings-status', 'p'),
  status: element('#status', 'h2'),
  stopAnswer: element('#stop-answer', 'button'),
  welcome: element('#welcome', 'section'),
  dialog: element('dialog', 'dialog'),
};

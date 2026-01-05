"use strict";

const STORAGE_KEYS = {
  PRIVATE_KEY: "privateKeyArmored",
  PRIVATE_FINGERPRINT: "privateKeyFingerprint",
  CONTACTS: "contacts",
  PREFS: "prefs"
};

const MESSAGE_REGEX =
  /-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/;

const DEFAULT_PREFS = {
  rememberPassphrase: false
};

const state = {
  privateKeyArmored: "",
  privateKeyFingerprint: "",
  contacts: [],
  prefs: { ...DEFAULT_PREFS },
  cachedPassphrase: null
};

const ui = {};
const chromeCall = (fn, ...args) =>
  new Promise((resolve, reject) => {
    fn(...args, (result) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(err);
      } else {
        resolve(result);
      }
    });
  });
const storageGet = (keys) =>
  chromeCall(chrome.storage.local.get.bind(chrome.storage.local), keys);
const storageSet = (items) =>
  chromeCall(chrome.storage.local.set.bind(chrome.storage.local), items);
const tabsQuery = (queryInfo) =>
  chromeCall(chrome.tabs.query.bind(chrome.tabs), queryInfo);
const tabsSendMessage = (tabId, message) =>
  chromeCall(chrome.tabs.sendMessage.bind(chrome.tabs), tabId, message);

document.addEventListener("DOMContentLoaded", () => {
  cacheUi();
  bindUi();
  initialize();
});

function cacheUi() {
  ui.domainStatus = document.getElementById("domain-status");
  ui.disabledOverlay = document.getElementById("disabled-overlay");
  ui.tabs = Array.from(document.querySelectorAll(".tab-button"));
  ui.panels = Array.from(document.querySelectorAll(".tab-panel"));

  ui.recipientList = document.getElementById("recipient-list");
  ui.encryptInput = document.getElementById("encrypt-input");
  ui.encryptOutput = document.getElementById("encrypt-output");
  ui.encryptBtn = document.getElementById("encrypt-btn");
  ui.encryptStatus = document.getElementById("encrypt-status");
  ui.encryptCopy = document.getElementById("copy-encrypt");
  ui.signMessage = document.getElementById("sign-message");

  ui.decryptInput = document.getElementById("decrypt-input");
  ui.decryptOutput = document.getElementById("decrypt-output");
  ui.decryptBtn = document.getElementById("decrypt-btn");
  ui.decryptStatus = document.getElementById("decrypt-status");
  ui.decryptCopy = document.getElementById("copy-decrypt");

  ui.privateKeyStatus = document.getElementById("private-key-status");
  ui.privateKeyInput = document.getElementById("private-key-input");
  ui.privateKeyBtn = document.getElementById("import-private-btn");
  ui.privateKeyFile = document.getElementById("import-private-file");

  ui.contactName = document.getElementById("contact-name");
  ui.contactKeyInput = document.getElementById("contact-key-input");
  ui.contactBtn = document.getElementById("import-contact-btn");
  ui.contactFile = document.getElementById("import-contact-file");

  ui.contactsList = document.getElementById("contacts-list");
  ui.contactsStatus = document.getElementById("contacts-status");
  ui.scanPageKeys = document.getElementById("scan-page-keys");
  ui.pageKeysResults = document.getElementById("page-keys-results");
  ui.exportContacts = document.getElementById("export-contacts");

  ui.rememberPassphrase = document.getElementById("remember-passphrase");
  ui.clearPassphrase = document.getElementById("clear-passphrase");
  ui.settingsStatus = document.getElementById("settings-status");
}

function bindUi() {
  ui.tabs.forEach((tab) =>
    tab.addEventListener("click", () => switchTab(tab.dataset.tab))
  );
  ui.encryptBtn.addEventListener("click", onEncrypt);
  ui.decryptBtn.addEventListener("click", onDecrypt);
  ui.encryptCopy.addEventListener("click", () =>
    copyToClipboard(ui.encryptOutput.value, ui.encryptStatus)
  );
  ui.decryptCopy.addEventListener("click", () =>
    copyToClipboard(ui.decryptOutput.value, ui.decryptStatus)
  );
  ui.privateKeyBtn.addEventListener("click", onImportPrivateKey);
  ui.privateKeyFile.addEventListener("change", onImportPrivateFile);
  ui.contactBtn.addEventListener("click", onImportContact);
  ui.contactFile.addEventListener("change", onImportContactFile);
  ui.scanPageKeys.addEventListener("click", onScanPageKeys);
  ui.exportContacts.addEventListener("click", onExportContacts);
  ui.rememberPassphrase.addEventListener("change", onRememberPassphraseChange);
  ui.clearPassphrase.addEventListener("click", () => {
    state.cachedPassphrase = null;
    setStatus(ui.settingsStatus, "Cached passphrase cleared.", "success");
  });
}

async function initialize() {
  await loadState();
  renderAll();
  const isActive = await checkActiveDomain();
  setDomainState(isActive);
}

function switchTab(tabId) {
  ui.tabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === tabId);
  });
  ui.panels.forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabId}`);
  });
}

async function loadState() {
  const data = await storageGet([
    STORAGE_KEYS.PRIVATE_KEY,
    STORAGE_KEYS.PRIVATE_FINGERPRINT,
    STORAGE_KEYS.CONTACTS,
    STORAGE_KEYS.PREFS
  ]);
  state.privateKeyArmored = data[STORAGE_KEYS.PRIVATE_KEY] || "";
  state.privateKeyFingerprint = data[STORAGE_KEYS.PRIVATE_FINGERPRINT] || "";
  state.contacts = data[STORAGE_KEYS.CONTACTS] || [];
  state.prefs = { ...DEFAULT_PREFS, ...(data[STORAGE_KEYS.PREFS] || {}) };
  ui.rememberPassphrase.checked = !!state.prefs.rememberPassphrase;
}

async function savePrefs() {
  await storageSet({
    [STORAGE_KEYS.PREFS]: state.prefs
  });
}

function renderAll() {
  renderRecipients();
  renderContacts();
  renderPrivateKeyStatus();
}

function renderRecipients() {
  ui.recipientList.innerHTML = "";
  if (!state.contacts.length) {
    ui.recipientList.textContent = "No contacts yet.";
    ui.recipientList.classList.add("muted");
    return;
  }
  ui.recipientList.classList.remove("muted");
  state.contacts.forEach((contact) => {
    const label = document.createElement("label");
    label.className = "checkbox contact-item";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = contact.id;
    const meta = document.createElement("div");
    meta.className = "contact-meta";
    const name = document.createElement("div");
    name.textContent = contact.name || "Unnamed contact";
    const fingerprint = document.createElement("div");
    fingerprint.className = "muted";
    fingerprint.textContent = formatFingerprint(contact.fingerprint);
    meta.appendChild(name);
    meta.appendChild(fingerprint);
    label.appendChild(checkbox);
    label.appendChild(meta);
    ui.recipientList.appendChild(label);
  });
}

function renderContacts() {
  ui.contactsList.innerHTML = "";
  if (!state.contacts.length) {
    ui.contactsList.textContent = "No contacts yet.";
    ui.contactsList.classList.add("muted");
    return;
  }
  ui.contactsList.classList.remove("muted");
  state.contacts.forEach((contact) => {
    const item = document.createElement("div");
    item.className = "contact-item";
    const meta = document.createElement("div");
    meta.className = "contact-meta";
    const name = document.createElement("div");
    name.textContent = contact.name || "Unnamed contact";
    const fingerprint = document.createElement("div");
    fingerprint.className = "muted";
    fingerprint.textContent = formatFingerprint(contact.fingerprint);
    meta.appendChild(name);
    meta.appendChild(fingerprint);

    const actions = document.createElement("div");
    actions.className = "contact-actions";
    const editBtn = document.createElement("button");
    editBtn.className = "ghost";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => onEditContact(contact.id));
    const deleteBtn = document.createElement("button");
    deleteBtn.className = "ghost";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", () => onDeleteContact(contact.id));
    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);

    item.appendChild(meta);
    item.appendChild(actions);
    ui.contactsList.appendChild(item);
  });
}

function renderPrivateKeyStatus() {
  if (state.privateKeyArmored) {
    ui.privateKeyStatus.textContent = state.privateKeyFingerprint
      ? `Private key imported (${formatFingerprint(state.privateKeyFingerprint)})`
      : "Private key imported.";
  } else {
    ui.privateKeyStatus.textContent = "No private key imported.";
  }
}

function setDomainState(isActive) {
  if (isActive) {
    ui.domainStatus.textContent = "Active on manifold.markets";
    ui.domainStatus.style.background = "#d7efe7";
    ui.disabledOverlay.classList.add("hidden");
    setControlsDisabled(false);
  } else {
    ui.domainStatus.textContent = "Disabled outside manifold.markets";
    ui.domainStatus.style.background = "#f1d8c7";
    ui.disabledOverlay.classList.remove("hidden");
    setControlsDisabled(true);
  }
}

function setControlsDisabled(disabled) {
  document
    .querySelectorAll("input, textarea, button")
    .forEach((el) => (el.disabled = disabled));
}

async function checkActiveDomain() {
  const tabs = await tabsQuery({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  if (!activeTab || !activeTab.url) {
    return false;
  }
  return isManifoldUrl(activeTab.url);
}

function isManifoldUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === "manifold.markets" ||
      parsed.hostname === "www.manifold.markets"
    );
  } catch (err) {
    return false;
  }
}

async function onEncrypt() {
  setStatus(ui.encryptStatus, "");
  if (!ensureOpenPgp(ui.encryptStatus)) {
    return;
  }
  const plaintext = ui.encryptInput.value.trim();
  if (!plaintext) {
    setStatus(ui.encryptStatus, "Enter plaintext to encrypt.", "error");
    return;
  }
  const recipients = getSelectedRecipients();
  if (!recipients.length) {
    setStatus(ui.encryptStatus, "Select at least one contact.", "error");
    return;
  }
  try {
    const publicKeys = await Promise.all(
      recipients.map((contact) =>
        window.openpgp.readKey({ armoredKey: contact.armored })
      )
    );
    const message = await window.openpgp.createMessage({ text: plaintext });
    let signingKey;
    if (ui.signMessage.checked) {
      signingKey = await getDecryptedPrivateKey();
    }
    const encryptedResult = await window.openpgp.encrypt({
      message,
      encryptionKeys: publicKeys,
      signingKeys: signingKey,
      format: "armored"
    });
    ui.encryptOutput.value = coerceArmored(encryptedResult);
    setStatus(ui.encryptStatus, "Message encrypted.", "success");
  } catch (err) {
    setStatus(ui.encryptStatus, normalizeError(err), "error");
  }
}

async function onDecrypt() {
  setStatus(ui.decryptStatus, "");
  if (!ensureOpenPgp(ui.decryptStatus)) {
    return;
  }
  const armored = ui.decryptInput.value.trim();
  if (!armored) {
    setStatus(ui.decryptStatus, "Paste ciphertext to decrypt.", "error");
    return;
  }
  try {
    const decryptedKey = await getDecryptedPrivateKey();
    const normalized = extractArmoredMessage(armored);
    const message = await window.openpgp.readMessage({
      armoredMessage: normalized
    });
    const result = await window.openpgp.decrypt({
      message,
      decryptionKeys: decryptedKey
    });
    ui.decryptOutput.value = result.data;
    setStatus(ui.decryptStatus, "Message decrypted.", "success");
  } catch (err) {
    setStatus(ui.decryptStatus, normalizeError(err), "error");
  }
}

async function onImportPrivateKey() {
  setStatus(ui.contactsStatus, "");
  if (!ensureOpenPgp(ui.contactsStatus)) {
    return;
  }
  const armored = ui.privateKeyInput.value.trim();
  if (!armored) {
    setStatus(ui.contactsStatus, "Paste a private key to import.", "error");
    return;
  }
  try {
    const key = await window.openpgp.readPrivateKey({ armoredKey: armored });
    const fingerprint = key.getFingerprint();
    await storageSet({
      [STORAGE_KEYS.PRIVATE_KEY]: armored,
      [STORAGE_KEYS.PRIVATE_FINGERPRINT]: fingerprint
    });
    state.privateKeyArmored = armored;
    state.privateKeyFingerprint = fingerprint;
    ui.privateKeyInput.value = "";
    renderPrivateKeyStatus();
    setStatus(ui.contactsStatus, "Private key imported.", "success");
  } catch (err) {
    setStatus(ui.contactsStatus, normalizeError(err), "error");
  }
}

async function onImportPrivateFile(event) {
  const file = event.target.files[0];
  if (!file) {
    return;
  }
  const text = await file.text();
  ui.privateKeyInput.value = text;
  event.target.value = "";
}

async function onImportContact() {
  setStatus(ui.contactsStatus, "");
  if (!ensureOpenPgp(ui.contactsStatus)) {
    return;
  }
  const armored = ui.contactKeyInput.value.trim();
  if (!armored) {
    setStatus(ui.contactsStatus, "Paste a public key to import.", "error");
    return;
  }
  try {
    const key = await window.openpgp.readKey({ armoredKey: armored });
    const fingerprint = key.getFingerprint();
    if (state.contacts.some((c) => c.fingerprint === fingerprint)) {
      setStatus(ui.contactsStatus, "That key is already imported.", "error");
      return;
    }
    const name = ui.contactName.value.trim() || "Unnamed contact";
    const newContact = {
      id: crypto.randomUUID(),
      name,
      fingerprint,
      armored
    };
    state.contacts = [...state.contacts, newContact];
    await storageSet({
      [STORAGE_KEYS.CONTACTS]: state.contacts
    });
    ui.contactName.value = "";
    ui.contactKeyInput.value = "";
    renderRecipients();
    renderContacts();
    setStatus(ui.contactsStatus, "Contact imported.", "success");
  } catch (err) {
    setStatus(ui.contactsStatus, normalizeError(err), "error");
  }
}

async function onImportContactFile(event) {
  const file = event.target.files[0];
  if (!file) {
    return;
  }
  const text = await file.text();
  ui.contactKeyInput.value = text;
  event.target.value = "";
}

async function onScanPageKeys() {
  setStatus(ui.contactsStatus, "");
  ui.pageKeysResults.textContent = "";
  if (!ensureOpenPgp(ui.contactsStatus)) {
    return;
  }
  try {
    const [tab] = await tabsQuery({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      throw new Error("No active tab found.");
    }
    const response = await tabsSendMessage(tab.id, {
      type: "scan-public-keys"
    });
    if (!response || !response.keys || !response.keys.length) {
      ui.pageKeysResults.textContent = "No public keys found on this page.";
      ui.pageKeysResults.classList.add("muted");
      return;
    }
    ui.pageKeysResults.classList.remove("muted");
    renderPageKeyResults(response.keys);
  } catch (err) {
    setStatus(ui.contactsStatus, normalizeError(err), "error");
  }
}

function renderPageKeyResults(keys) {
  ui.pageKeysResults.innerHTML = "";
  keys.forEach(async (armored, index) => {
    const item = document.createElement("div");
    item.className = "page-key-item";
    const label = document.createElement("div");
    label.textContent = `Key ${index + 1}`;
    const fingerprint = document.createElement("div");
    fingerprint.className = "muted";
    let fingerprintValue = "";
    try {
      const key = await window.openpgp.readKey({ armoredKey: armored });
      fingerprintValue = key.getFingerprint();
      fingerprint.textContent = formatFingerprint(fingerprintValue);
    } catch (err) {
      fingerprint.textContent = "Unable to parse fingerprint.";
    }
    const actions = document.createElement("div");
    actions.className = "page-key-actions";
    const importBtn = document.createElement("button");
    importBtn.className = "ghost";
    importBtn.textContent = "Import";
    importBtn.addEventListener("click", async () => {
      const name =
        window.prompt("Name this contact:", "Imported from page") ||
        "Imported from page";
      await saveContactFromPage(armored, name, fingerprintValue);
    });
    actions.appendChild(importBtn);
    item.appendChild(label);
    item.appendChild(fingerprint);
    item.appendChild(actions);
    ui.pageKeysResults.appendChild(item);
  });
}

async function saveContactFromPage(armored, name, fingerprintValue) {
  setStatus(ui.contactsStatus, "");
  if (!ensureOpenPgp(ui.contactsStatus)) {
    return;
  }
  try {
    let fingerprint = fingerprintValue;
    if (!fingerprint) {
      const key = await window.openpgp.readKey({ armoredKey: armored });
      fingerprint = key.getFingerprint();
    }
    if (state.contacts.some((c) => c.fingerprint === fingerprint)) {
      setStatus(ui.contactsStatus, "That key is already imported.", "error");
      return;
    }
    const newContact = {
      id: crypto.randomUUID(),
      name: name || "Imported from page",
      fingerprint,
      armored
    };
    state.contacts = [...state.contacts, newContact];
    await storageSet({
      [STORAGE_KEYS.CONTACTS]: state.contacts
    });
    renderRecipients();
    renderContacts();
    setStatus(ui.contactsStatus, "Contact imported from page.", "success");
  } catch (err) {
    setStatus(ui.contactsStatus, normalizeError(err), "error");
  }
}

async function onExportContacts() {
  if (!state.contacts.length) {
    setStatus(ui.contactsStatus, "No contacts to export.", "error");
    return;
  }
  const payload = {
    exportedAt: new Date().toISOString(),
    contacts: state.contacts
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "manifold-contacts.json";
  link.click();
  URL.revokeObjectURL(url);
  setStatus(ui.contactsStatus, "Contacts exported.", "success");
}

function onRememberPassphraseChange(event) {
  state.prefs.rememberPassphrase = event.target.checked;
  if (!state.prefs.rememberPassphrase) {
    state.cachedPassphrase = null;
  }
  savePrefs();
}

async function onEditContact(contactId) {
  const contact = state.contacts.find((item) => item.id === contactId);
  if (!contact) {
    return;
  }
  const name = window.prompt("Edit contact name:", contact.name || "");
  if (name === null) {
    return;
  }
  contact.name = name.trim() || "Unnamed contact";
  await storageSet({
    [STORAGE_KEYS.CONTACTS]: state.contacts
  });
  renderRecipients();
  renderContacts();
  setStatus(ui.contactsStatus, "Contact updated.", "success");
}

async function onDeleteContact(contactId) {
  const contact = state.contacts.find((item) => item.id === contactId);
  if (!contact) {
    return;
  }
  const ok = window.confirm(`Delete contact "${contact.name}"?`);
  if (!ok) {
    return;
  }
  state.contacts = state.contacts.filter((item) => item.id !== contactId);
  await storageSet({
    [STORAGE_KEYS.CONTACTS]: state.contacts
  });
  renderRecipients();
  renderContacts();
  setStatus(ui.contactsStatus, "Contact deleted.", "success");
}

function getSelectedRecipients() {
  const selected = new Set(
    Array.from(ui.recipientList.querySelectorAll("input[type='checkbox']"))
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => checkbox.value)
  );
  return state.contacts.filter((contact) => selected.has(contact.id));
}

async function getDecryptedPrivateKey() {
  if (!state.privateKeyArmored) {
    throw new Error("No private key imported.");
  }
  const privateKey = await window.openpgp.readPrivateKey({
    armoredKey: state.privateKeyArmored
  });
  if (privateKey.isDecrypted && privateKey.isDecrypted()) {
    return privateKey;
  }
  const passphrase = await requestPassphrase();
  return window.openpgp.decryptKey({ privateKey, passphrase });
}

async function requestPassphrase() {
  if (state.prefs.rememberPassphrase && state.cachedPassphrase) {
    return state.cachedPassphrase;
  }
  const passphrase = window.prompt("Enter your private key passphrase:");
  if (passphrase === null || passphrase === "") {
    throw new Error("Passphrase required.");
  }
  if (state.prefs.rememberPassphrase) {
    state.cachedPassphrase = passphrase;
  }
  return passphrase;
}

function formatFingerprint(fingerprint) {
  if (!fingerprint) {
    return "";
  }
  return fingerprint.match(/.{1,4}/g).join(" ");
}

function extractArmoredMessage(text) {
  const match = text.match(MESSAGE_REGEX);
  if (match) {
    return normalizeArmored(match[0]);
  }
  return normalizeArmored(text);
}

function normalizeArmored(text) {
  return text.replace(/\r/g, "").trim();
}

function coerceArmored(value) {
  if (typeof value === "string") {
    return value;
  }
  if (value && typeof value.data === "string") {
    return value.data;
  }
  return String(value);
}

function ensureOpenPgp(statusEl) {
  if (!window.openpgp || window.openpgp._missing) {
    setStatus(
      statusEl,
      "OpenPGP library missing. Replace lib/openpgp.min.js.",
      "error"
    );
    return false;
  }
  return true;
}

function normalizeError(err) {
  if (!err) {
    return "Unknown error.";
  }
  const message = err.message || String(err);
  if (message.includes("No private key imported")) {
    return "No private key imported.";
  }
  if (message.toLowerCase().includes("passphrase")) {
    return "Incorrect passphrase.";
  }
  if (message.toLowerCase().includes("decrypt")) {
    return "Unable to decrypt message. Check that it is for your key.";
  }
  if (message.toLowerCase().includes("armor")) {
    return "Malformed armored text.";
  }
  return message;
}

function setStatus(element, text, type) {
  if (!element) {
    return;
  }
  element.textContent = text || "";
  element.classList.remove("error", "success");
  if (type) {
    element.classList.add(type);
  }
}

async function copyToClipboard(text, statusEl) {
  if (!text) {
    setStatus(statusEl, "Nothing to copy.", "error");
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    setStatus(statusEl, "Copied to clipboard.", "success");
  } catch (err) {
    setStatus(statusEl, "Clipboard copy failed.", "error");
  }
}
